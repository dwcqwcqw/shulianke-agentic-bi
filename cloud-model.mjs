import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { parseVisualPlan, visualPlanTool } from './chat-context.mjs';

const toolRounds = 8;
const toolLimit = 12;
const turnTimeout = 90000;
const summaryReserve = 25000;
const directAnswerTimeout = 45000;
const intentInstructions = [
  '你负责规划书链客 BI 的交付形式。结合本轮请求、已有对话和当前数据，判断用户的实际意图。',
  '普通问答、指标解释或只要数字用 text；能用一张图回答的问题用 inline；整体报表、多个独立图或需要并列比较多个维度用 split。',
  '只咨询图表选型时用 text，且 chartAdvice=true，例如「这个还可以改为什么图」「换成折线图合适吗」「柱状图和条形图哪个好」。给出可定位的 targetRef，kind 和 resumeIndex 填 null。不得将前一轮改图指令继承到这些提问。',
  '只有当最新一句要求执行或确认某个确定的更新时才用 edit。例如「把这张图改成折线图」「那就用横向条形图」「能帮我改成柱状图吗」。带问号也可以是请求，请按最新一句的含义判断。',
  '若用户要修改已有图，用 edit，并在可以唯一定位时给出 targetRef。仅切换图型且沿用原数据口径时填 styleOnly=true，kind 填新图类型。要求同时改变数据、指标或筛选时填 styleOnly=false。用含义判断，包容笔误，尊重用户明确指定的展示方式。',
  '如果用户要接续已有任务，用 resumeIndex 指向历史数组中相关的一项（从 0 开始），否则填 null。按原任务和当前补充一起判断布局。',
  'analysis 只有在用户确实要求诊断和优化转化、漏斗、购买或复购时填 conversion，否则填 general。',
  '对单图可选取一个现有来源及其确切指标名或标识，推荐图类型。没有明确对应时填 null，不猜测数据。',
  '多图用 charts 数组逐来源规划不同图形，每组提供 sourceId、kind，可选 metric。用户明确指定图型时填 explicit=true。相关性适合散点或气泡，结构适合环形，阶段转化适合漏斗，金额增减适合瀑布，同单位多系列适合分组柱，排名适合横向柱。选型遵从已有数据和用户要求；只有核对明细或缺少可画数值时才用表格。',
  '调用 studio_set_visual_plan 提交决定。只做交付规划，不回答业务问题。',
].join('\n');

async function* completionEvents(body) {
  let pending = '';
  let finished = false;
  const decoder = new TextDecoder();
  for await (const chunk of body) {
    pending += decoder.decode(chunk, { stream: true });
    if (pending.length > 1024 * 1024) throw new Error('模型响应过长。');
    let newline;
    while ((newline = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, newline).trimEnd();
      pending = pending.slice(newline + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      if (data) {
        const event = JSON.parse(data);
        const reason = event.choices?.[0]?.finish_reason;
        if (['stop', 'tool_calls', 'function_call'].includes(reason)) finished = true;
        yield event;
      }
    }
  }
  if (!finished) throw new Error('模型输出提前中断。');
}

export class CloudModel extends EventEmitter {
  #threads = new Map();
  #tools = new Map();

  constructor({ url, key, model, protocol, intentModel }) {
    super();
    this.responses = protocol === 'responses';
    this.endpoint = url && new URL(url.replace(/\/$/, '') + (this.responses ? '/responses' : '/chat/completions'));
    this.key = key;
    this.model = model;
    this.deepSeek = this.endpoint?.hostname === 'api.deepseek.com' && !this.responses;
    const kakouGemini = this.endpoint?.hostname === 'api.kakouai.com' && model === 'gemini-4-neon';
    this.intentModel = intentModel || (kakouGemini ? 'gemini-4-hydrogen' : model);
    this.jsonIntent = !this.responses && (this.deepSeek || this.endpoint?.hostname === 'api.kakouai.com' || this.intentModel !== model);
  }

  get ready() { return Boolean(this.endpoint && this.key && this.model); }

  async call(method, params) {
    if (method === 'account/read') return { account: { type: this.ready ? 'cloudModel' : 'unavailable' } };
    if (method === 'plugin/installed') return { marketplaces: [] };
    if (method === 'turn/intent') return this.#intent(params);
    if (method === 'thread/start') {
      if (!this.ready) throw new Error('云端模型配置不完整。');
      const id = randomUUID();
      this.#threads.set(id, {
        instructions: params.developerInstructions,
        tools: params.dynamicTools ?? [],
        toolLimit: Math.max(toolLimit, params.minimumToolCalls ?? 0),
        externalHistory: params.externalHistory === true,
        history: [],
      });
      // Old idle sessions can be recreated from browser history.
      for (const [key, thread] of this.#threads) {
        if (this.#threads.size <= 64) break;
        if (!thread.controller && key !== id) this.#threads.delete(key);
      }
      return { thread: { id }, model: this.model };
    }
    const thread = this.#threads.get(params?.threadId);
    if (method === 'turn/interrupt') {
      thread?.controller?.abort();
      return {};
    }
    if (method !== 'turn/start' || !thread) throw new Error('云端会话已过期，请重试。');
    const id = randomUUID();
    const turn = { id, threadId: params.threadId };
    const controller = new AbortController();
    thread.controller = controller;
    const text = params.input.filter(item => item.type === 'text').map(item => item.text).join('\n');
    const attachments = params.input.filter(item => item.type === 'attachmentText').map(item => item.text);
    const images = params.input.filter(item => item.type === 'image').map(item => item.url);
    setImmediate(() => this.#run(thread, turn, text, attachments, images, controller,
      params.directAnswer === true, params.firstToolName));
    return { turn: { id } };
  }

  async #intent(context) {
    if (this.jsonIntent) return this.#jsonIntent(context);
    const transcript = [
      { role: 'system', content: intentInstructions },
      { role: 'user', content: JSON.stringify(context) },
    ];
    const planTool = { name: visualPlanTool.name, description: visualPlanTool.description, parameters: visualPlanTool.inputSchema };
    const body = this.responses ? {
      input: transcript, store: false, max_output_tokens: 1800,
      tools: [{ type: 'function', ...planTool, strict: false }],
      tool_choice: { type: 'function', name: planTool.name },
    } : {
      messages: transcript, ...(this.endpoint.hostname === 'api.openai.com' ? { max_completion_tokens: 1800 } : { max_tokens: 1800 }),
      tools: [{ type: 'function', function: planTool }],
      tool_choice: { type: 'function', function: { name: planTool.name } },
    };
    try {
      const response = await fetch(this.endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(27000),
        headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify({ model: this.intentModel, stream: true, ...body }),
      });
      if (!response.ok || !response.body) {
        console.error('BI 意图规划的模型状态：', response.status);
        return null;
      }
      let text = '';
      let toolArgs = '';
      let toolName = '';
      for await (const event of completionEvents(response.body)) {
        if (['response.failed', 'response.incomplete', 'error'].includes(event.type) || event.error) return null;
        if (event.type === 'response.function_call_arguments.done' && event.arguments) {
          const plan = parseVisualPlan(JSON.parse(event.arguments));
          if (plan) return plan;
        }
        if (event.type === 'response.completed') {
          const called = event.response?.output?.find(item => item.type === 'function_call' && item.name === planTool.name);
          if (called?.arguments) return parseVisualPlan(JSON.parse(called.arguments));
          break;
        }
        for (const item of event.choices?.[0]?.delta?.tool_calls ?? []) {
          if (item.index != null && item.index !== 0) continue;
          toolName += item.function?.name ?? '';
          toolArgs += item.function?.arguments ?? '';
        }
        text += (this.responses ? event.type === 'response.output_text.delta' && event.delta : event.choices?.[0]?.delta?.content) || '';
      }
      if (toolName === planTool.name && toolArgs) return parseVisualPlan(JSON.parse(toolArgs));
      const json = text.match(/\{[\s\S]*\}/)?.[0];
      return json ? parseVisualPlan(JSON.parse(json)) : null;
    } catch (error) {
      console.error('BI 意图识别未返回有效结果：', error.name);
      return null;
    }
  }

  async #jsonIntent(context) {
    const instruction = intentInstructions.replace('调用 studio_set_visual_plan 提交决定。只做交付规划，不回答业务问题。',
      '仅输出 JSON 对象，字段 layout、resumeIndex、analysis、sourceId、metric、kind、targetRef、chartAdvice、styleOnly、charts。单图 kind 用 bar、ranked、line、area、pie、donut、scatter、bubble、grouped、funnel 或 waterfall；将已有图改成数据表时可用 table。只做交付规划。');
    const messages = [{ role: 'system', content: instruction }, { role: 'user', content: JSON.stringify(context) }];
    const signal = AbortSignal.timeout(26000);
    let model = this.intentModel;
    let responseFormat = { type: 'json_object' };
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetch(this.endpoint, {
          method: 'POST', redirect: 'error', signal,
          headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model, messages, max_tokens: 1400, stream: false,
            ...(this.deepSeek ? { thinking: { type: 'disabled' } } : {}),
            ...(responseFormat ? { response_format: responseFormat } : {}) }),
        });
        if (response.ok) {
          const output = (await response.json()).choices?.[0]?.message;
          const content = output?.content;
          const json = typeof content === 'string' ? content.match(/\{[\s\S]*\}/)?.[0] : null;
          const plan = parseVisualPlan(output?.parsed ?? (json ? JSON.parse(json) : null));
          if (plan) return plan;
        } else {
          await response.body?.cancel().catch(() => {});
          if (![400, 403, 404, 422].includes(response.status)) break;
          if (response.status === 403 || response.status === 404) model = this.model;
        }
        responseFormat = null;
      }
    } catch (error) {
      console.error('BI 意图规划请求未完成：', error.name);
    }
    return null;
  }

  async #run(thread, turn, text, attachments, images, controller, directAnswer, firstToolName) {
    const summarizeAt = Date.now() + turnTimeout - summaryReserve;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(directAnswer ? directAnswerTimeout : turnTimeout)]);
    const notify = (method, data) => this.emit('notification', method, { threadId: turn.threadId, ...data });
    const turnText = [...attachments, text].join('\n\n');
    const content = images.length ? [
      { type: this.responses ? 'input_text' : 'text', text: turnText },
      ...images.map(url => this.responses ? { type: 'input_image', image_url: url, detail: 'auto' }
        : { type: 'image_url', image_url: { url, detail: 'auto' } }),
    ] : turnText;
    const messages = [
      { role: 'system', content: thread.instructions }, ...thread.history, { role: 'user', content },
    ];
    const tools = (directAnswer ? [] : thread.tools).map(({ name, description, inputSchema }) => ({
      type: 'function', function: { name, description, parameters: inputSchema },
    }));
    let status = 'failed';
    let toolCount = 0;
    try {
      for (let round = 0; round <= toolRounds; round++) {
        const concluding = tools.length > 0 &&
          (round === toolRounds || toolCount >= thread.toolLimit || Date.now() >= summarizeAt);
        const allowedTools = concluding ? [] : tools;
        const forceFirst = (!this.jsonIntent || this.deepSeek) && round === 0 && allowedTools.some(tool => tool.function.name === firstToolName);
        const toolChoice = forceFirst ? { tool_choice: this.responses
          ? { type: 'function', name: firstToolName }
          : { type: 'function', function: { name: firstToolName } } } : {};
        const modelMessages = concluding ? [...messages, { role: 'user',
          content: '本轮查询已结束。根据已经获得的数据直接给出最终答复，指出仍缺少的证据。' }] : messages;
        const body = this.responses ? {
          input: modelMessages, store: false, max_output_tokens: 2200, include: ['reasoning.encrypted_content'],
          ...(allowedTools.length ? { tools: allowedTools.map(({ function: tool }) => ({ type: 'function', ...tool, strict: false })) } : {}), ...toolChoice,
        } : {
          messages: modelMessages, ...(this.endpoint.hostname === 'api.openai.com' ? { max_completion_tokens: 2200 } : { max_tokens: 2200 }),
          ...(this.deepSeek ? { thinking: { type: 'disabled' } } : {}),
          ...(allowedTools.length ? { tools: allowedTools } : {}), ...toolChoice,
        };
        const response = await fetch(this.endpoint, {
          method: 'POST', signal, redirect: 'error',
          headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify({ model: this.model, stream: true, ...body }),
        });
        if (!response.ok || !response.body) {
          if (images.length && [400, 413, 415, 422].includes(response.status)) {
            notify('item/agentMessage/delta', { delta: '云端模型没有受理这组图片。可以把图片缩小后重试，或先发一张 PNG 或 JPG。' });
          }
          throw new Error(`模型 API 请求失败 (${response.status})。`);
        }
        let content = '';
        let reasoning = '';
        let responseItems;
        const calls = new Map();
        for await (const event of completionEvents(response.body)) {
          if (event.type === 'response.incomplete' || ['length', 'content_filter'].includes(event.choices?.[0]?.finish_reason)) {
            const reason = event.response?.incomplete_details?.reason;
            throw new Error(reason === 'max_output_tokens' || event.choices?.[0]?.finish_reason === 'length'
              ? '模型输出达到长度上限。' : '模型输出未完成。');
          }
          if (event.error || ['error', 'response.failed'].includes(event.type)) {
            throw new Error('模型 API 返回错误或未完成结果。');
          }
          if (this.responses) {
            if (event.type === 'response.output_text.delta') {
              content += event.delta;
              notify('item/agentMessage/delta', { delta: event.delta });
            }
            if (event.type === 'response.completed') {
              responseItems = event.response.output;
              for (const item of responseItems) {
                if (item.type === 'function_call') calls.set(item.call_id, { id: item.call_id,
                  function: { name: item.name, arguments: item.arguments } });
              }
              break;
            }
            continue;
          }
          const delta = event.choices?.[0]?.delta;
          if (!delta) continue;
          if (typeof delta.content === 'string') {
            content += delta.content;
            notify('item/agentMessage/delta', { delta: delta.content });
          }
          if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
          for (const part of delta.tool_calls ?? []) {
            const call = calls.get(part.index) ?? { id: '', type: 'function', function: { name: '', arguments: '' } };
            call.id += part.id ?? '';
            call.function.name += part.function?.name ?? '';
            call.function.arguments += part.function?.arguments ?? '';
            calls.set(part.index, call);
          }
        }
        if (!calls.size) {
          if (!content.trim()) throw new Error('模型没有返回可显示的结果。');
          if (!thread.externalHistory) {
            thread.history = [...thread.history, { role: 'user', content: text.slice(-12000) },
              { role: 'assistant', content }].slice(-6);
          }
          notify('item/completed', { item: { type: 'agentMessage', phase: 'final_answer', text: content } });
          status = 'completed';
          break;
        }
        if (!allowedTools.length) throw new Error('模型在总结阶段仍请求执行工具。');
        const toolCalls = [...calls.values()];
        if (this.responses) messages.push(...responseItems);
        else messages.push({ role: 'assistant', content: content || null, tool_calls: toolCalls,
          ...(reasoning ? { reasoning_content: reasoning } : {}) });
        for (const call of toolCalls) {
          signal.throwIfAborted();
          const { name, arguments: rawArgs } = call.function;
          if (!call.id) throw new Error('模型未返回工具调用标识。');
          const canRun = toolCount < thread.toolLimit && Date.now() < summarizeAt;
          if (canRun) toolCount++;
          let output = canRun ? '工具或参数不可用。'
            : '本轮查询已达到上限。请根据已经取得的数据回答，明确哪些结果还无法确认。';
          if (canRun && typeof rawArgs === 'string' && rawArgs.length < 24000 && thread.tools.some(tool => tool.name === name)) {
            let args;
            try { args = JSON.parse(rawArgs); } catch { /* Return a tool error the model can correct. */ }
            if (args && typeof args === 'object' && !Array.isArray(args)) {
              output = await this.#runTool({ threadId: turn.threadId, turnId: turn.id, tool: name, arguments: args }, signal);
            }
          }
          messages.push(this.responses ? { type: 'function_call_output', call_id: call.id, output }
            : { role: 'tool', tool_call_id: call.id, content: output });
        }
      }
    } catch (error) {
      if (controller.signal.aborted) status = 'interrupted';
      else console.error('Cloud model:', error.name === 'TimeoutError' ? 'request timeout' : error.message.split('\n')[0]);
    } finally {
      thread.controller = null;
      notify('turn/completed', { turn: { id: turn.id, status } });
    }
  }

  #runTool(request, signal) {
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        this.#tools.delete(id);
        signal.removeEventListener('abort', cancel);
      };
      const cancel = () => { cleanup(); reject(signal.reason); };
      this.#tools.set(id, result => {
        cleanup();
        const output = result.contentItems?.map(item => item.text).filter(Boolean).join('\n');
        resolve(output && output.length < 140000 ? output : '工具返回的数据过多或不可用，请缩小范围。');
      });
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
      else if (!this.emit('tool', id, request)) this.respondToTool(id, {});
    });
  }

  respondToTool(id, result) { this.#tools.get(id)?.(result); }

  close() {
    for (const thread of this.#threads.values()) thread.controller?.abort();
    this.#threads.clear();
  }
}
