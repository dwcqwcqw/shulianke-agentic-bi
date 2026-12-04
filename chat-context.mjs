import { graphTypes } from './chart-design.mjs';

const chartKind = { enum: [...graphTypes, null] };

const restyleKinds = new Map([
  ['柱状图', 'bar'], ['柱形图', 'bar'], ['折线图', 'line'], ['面积图', 'area'],
  ['横向条形图', 'ranked'], ['条形图', 'ranked'], ['明细表', 'table'],
]);

export function explicitChartRestyle(message) {
  const request = message.trim().replace(/[。！!]+$/, '')
    .replace(/[，,。；;]\s*(?:(?:数据|统计|数据统计)口径|数据|筛选)(?:保持不变|不变|保持原样)$/, '');
  const change = /^(.*?)\s*(?:改成|换成|改为|换为|转成|转为|切换为|切换成|切换到|切成)\s*(柱状图|柱形图|折线图|面积图|横向条形图|条形图|明细表)(?:吧|试试)?$/.exec(request);
  if (!change) return null;
  const instruction = change[1].replace(/[「『“"《][^」』”"》]+[」』”"》]/g, '');
  if (/不要|别|不用|无需|不想|然后|并且|同时|顺便|另外|新建|筛选|排序|按(?:照|商家|日期|商品)|[，,。；;？！?]/.test(instruction)) return null;
  const subject = change[1].trim().replace(/^(?:(?:请|帮我|把|将|再|麻烦你)\s*)+/, '');
  return { kind: restyleKinds.get(change[2]), subject };
}

export function asksForChartOptions(message) {
  const request = message.trim().replace(/[？！?!。]+$/, '')
    .replace(/^(?:请问|我想知道|想了解)[，,\s]*/, '')
    .replace(/[「『“"《][^」』”"》]+[」』”"》]/g, '图卡');
  const tail = /(?:什么|哪(?:些|几种|一种|种|一类|类|个))(?:样的|类型的)?\s*(?:图表|图形|图型|图)(?:更合适|比较合适|合适|更好|好|呢|吗)?$/.exec(request);
  if (!tail) return false;
  const lead = request.slice(0, tail.index).trim();
  return /^(?:(?:这(?:个|张|幅|组)(?:原?图(?:表|卡|形)?|报表)?|它|当前(?:这张)?图(?:表|卡)?|(?:原|上面那张|刚才那张|上一张|现有)图(?:表|卡)?|图表|图卡)\s*)?(?:(?:还)?(?:可以|能|适合|应该)|推荐)?\s*(?:(?:改|换|切换)(?:成|为|到)?|用|选|画|做成|展示为|(?:还)?有)?$/.test(lead);
}

export function resolveRestyleTarget(targets, subject) {
  const candidates = [...targets.values()];
  const named = candidates.filter(({ title }) => title.length > 1 && subject.includes(title));
  if (named.length) return named.length === 1 ? named[0] : undefined;
  if (/[「『“"《]/.test(subject)) return;
  const context = ['明确引用', '当前预览'].map(location =>
    candidates.filter(candidate => candidate.location.includes(location))).find(items => items.length);
  const hint = [...restyleKinds].find(([name]) => subject.endsWith(name))?.[1];
  if (hint && context?.length > 1) {
    const matching = context.filter(candidate => (candidate.config.kind ?? candidate.config.chart_type) === hint);
    if (matching.length === 1) return matching[0];
  }
  if (context) return context.length === 1 ? context[0] : undefined;
  if (candidates.length === 1) return candidates[0];
}

export const visualPlanTool = {
  type: 'function',
  name: 'studio_set_visual_plan',
  description: '根据当前请求和会话上下文确定本轮要交付文字、单图、多图或修改已有图，并记录需接续的任务。',
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['layout', 'resumeIndex', 'analysis'],
    properties: {
      layout: { enum: ['text', 'inline', 'split', 'edit'] },
      resumeIndex: { type: ['integer', 'null'], description: '接续任务在历史数组中的从 0 开始的索引。新任务填 null。' },
      analysis: { enum: ['conversion', 'general'] },
      sourceId: { type: ['string', 'null'] },
      metric: { type: ['string', 'null'] },
      kind: { enum: [...graphTypes, 'table', null] },
      chartAdvice: { type: 'boolean', description: '本轮只咨询图形选择、适用性或备选图型，没有要求现在改图。' },
      styleOnly: { type: 'boolean', description: '仅修改原图类型，维度、指标、筛选、范围和数据保持不变。' },
      targetRef: { type: ['string', 'null'] },
      charts: { type: 'array', maxItems: 6, items: {
        type: 'object', additionalProperties: false, required: ['sourceId', 'kind'],
        properties: { sourceId: { type: 'string' }, kind: chartKind,
          metric: { type: ['string', 'null'] }, explicit: { type: 'boolean' } },
      } },
    },
  },
};

export function parseVisualPlan(value) {
  if (!value || !visualPlanTool.inputSchema.properties.layout.enum.includes(value.layout)) return null;
  if (value.chartAdvice === true) return {
    layout: 'text', chartAdvice: true, analysis: 'general', resumeIndex: null, kind: null,
    ...(typeof value.targetRef === 'string' && value.targetRef.length <= 220 ? { targetRef: value.targetRef } : {}),
  };
  return {
    layout: value.layout,
    resumeIndex: Number.isSafeInteger(value.resumeIndex) && value.resumeIndex >= 0 ? value.resumeIndex : null,
    analysis: value.analysis === 'conversion' ? 'conversion' : 'general',
    kind: (value.layout === 'edit' ? visualPlanTool.inputSchema.properties.kind : chartKind).enum.includes(value.kind) ? value.kind : null,
    styleOnly: value.layout === 'edit' && value.styleOnly === true,
    ...(Array.isArray(value.charts) ? { charts: value.charts.slice(0, 6).filter(chart =>
      typeof chart?.sourceId === 'string' && chart.sourceId.length <= 220 && graphTypes.includes(chart.kind))
      .map(({ sourceId, kind, metric, explicit }) => ({ sourceId, kind, explicit: explicit === true,
        ...(typeof metric === 'string' && metric.length <= 160 ? { metric } : {}) })) } : {}),
    ...Object.fromEntries(['sourceId', 'metric', 'targetRef'].flatMap(field =>
      typeof value[field] === 'string' && value[field].length <= 220 ? [[field, value[field]]] : [])),
  };
}

export function legacyChatTurns(messages) {
  const turns = [];
  for (const item of Array.isArray(messages) ? messages.slice(-24) : []) {
    if (typeof item?.text !== 'string') continue;
    if (item.role === 'user' && item.text.trim()) {
      const message = item.text.trim().slice(0, 4000);
      turns.push({ message, goal: message,
        dataKey: typeof item.dataKey === 'string' ? item.dataKey : null, status: 'incomplete' });
    } else if (item.role === 'assistant' && turns.length) {
      const turn = turns.at(-1);
      turn.answer = item.text.slice(0, 2200);
      turn.status = item.status ? 'incomplete' : 'completed';
    }
  }
  return turns.slice(-8);
}

export function historyForModel(turns, dataKey) {
  return turns.map(turn => {
    const sameScope = turn.dataKey != null && turn.dataKey === dataKey && !turn.temporary;
    return { 用户: turn.message, 任务: turn.goal, 状态: turn.status ?? 'incomplete',
      ...(sameScope && turn.status === 'completed' && turn.answer ? { 已答: turn.answer } : {}),
      ...(sameScope && turn.reports?.length ? { 已交付报表: turn.reports } : {}),
      ...(turn.temporary ? { 临时附件: '历史附件已处理。如需再分析原件，请用户重新附上。' } : {}) };
  });
}

const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const rate = (numerator, denominator) => denominator > 0 ? number.format(100 * numerator / denominator) + '%' : '无可用分母';

export function conversionBrief(evidence) {
  if (!evidence.length) return '';
  const panels = new Map(evidence.map(panel => [panel.id, panel]));
  const lines = ['### 转化分析与优化建议', '数据范围为 ' + evidence[0].coverage + '，来自本轮所选内部模拟数据。'];
  const overview = panels.get('demo-overview')?.totals;
  if (overview) {
    lines.push('**经营总览** · ' + number.format(overview.visits) + ' 名访客中，' + number.format(overview.added) +
      ' 人新增企微，转化率 ' + rate(overview.added, overview.visits) + '。AI 私域的 ' +
      number.format(overview.private_entries) + ' 人是预览计数，先核实统计口径，再纳入正式漏斗。');
  }
  const channels = panels.get('demo-channels');
  if (channels) {
    const ranked = channels.rows.filter(row => row.visits > 0).sort((a, b) => a.added / a.visits - b.added / b.visits);
    const low = ranked[0];
    const high = ranked.at(-1);
    if (low && high) lines.push('**渠道导粉** · ' + ranked.map(row =>
      row.label + ' ' + rate(row.added, row.visits) + '（' + number.format(row.added) + '/' + number.format(row.visits) + '）').join('，') +
      '。优先在「' + low.label + '」测试加企微入口的位置与首屏利益点，用「' + high.label + '」的入口做对照。');
  }
  const payment = panels.get('demo-payment');
  if (payment) {
    const { fans, buyers, repeat_buyers, net_paid_per_fan } = payment.totals;
    const books = payment.rows.filter(row => row.fans > 0).sort((a, b) => a.buyers / a.fans - b.buyers / b.fans);
    const low = books[0];
    lines.push('**支付与复购** · ' + number.format(buyers) + '/' + number.format(fans) + ' 名新增企微用户购买，购买率 ' +
      rate(buyers, fans) + '。' + number.format(repeat_buyers) + ' 名购买者复购，占 ' + rate(repeat_buyers, buyers) +
      '，单粉净支付 ¥' + number.format(net_paid_per_fan) + '。' + (low ? '商品购买率为 ' +
        books.map(row => row.label + ' ' + rate(row.buyers, row.fans) + '（' + number.format(row.fans) + ' 人）').join('，') +
        '。先抽查「' + low.label + '」首购前的流失，再测试购买后的定时跟进。' : ''));
  }
  const settlement = panels.get('demo-settlement');
  if (settlement) {
    const { paid, refund, net_paid, merchant_share } = settlement.totals;
    const top = [...settlement.rows].filter(row => row.paid > 0).sort((a, b) => b.refund / b.paid - a.refund / a.paid)[0];
    lines.push('**分成结算** · 支付 ¥' + number.format(paid) + '，退款 ¥' + number.format(refund) +
      '（金额退款率 ' + rate(refund, paid) + '），净支付 ¥' + number.format(net_paid) +
      '，商家分成 ¥' + number.format(merchant_share) + '。' + (top ? '先核查「' + top.label + '」的退款原因，金额退款率为 ' +
        rate(top.refund, top.paid) + '。' : ''));
  }
  lines.push('各表按各自分母计算。按来源场景和按商品的汇总缺少逐单连接键，适合分别定位问题。实验观察加企微率、购买率、复购率和金额退款率，结合样本人数判断变化。');
  return lines.join('\n\n');
}
