import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const command = process.env.DATA_STUDIO_SUPERSET_MCP ||
  fileURLToPath(new URL('../../../kpi-5-11/work/superset/mcp_stdio.sh', import.meta.url));
const httpMcpUrl = process.env.DATA_STUDIO_SUPERSET_MCP_URL;
export const supersetOrigin = new URL(process.env.DATA_STUDIO_SUPERSET_URL || 'http://127.0.0.1:8896').origin;

function issueServiceToken(secret) {
  const base64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const payload = base64({ alg: 'HS256', typ: 'JWT' }) + '.' + base64({
    sub: 'codex_superset', iss: 'shulianke-studio', aud: 'shulianke-superset', iat, exp: iat + 120,
  });
  return payload + '.' + createHmac('sha256', secret).update(payload).digest('base64url');
}

class SupersetConnection {
  #ready;
  #process;
  #http;
  #sequence = 0;
  #pending = new Map();

  async start() {
    if (this.#ready) return this.#ready;
    const child = spawn(command, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    this.#process = child;
    createInterface({ input: child.stdout }).on('line', line => {
      try {
        const message = JSON.parse(line);
        const request = this.#pending.get(message.id);
        if (!request) return;
        this.#pending.delete(message.id);
        if (message.error) request.reject(new Error(message.error.message));
        else request.resolve(message.result);
      } catch {
        // Ignore process output that is not an MCP response.
      }
    });
    const disconnect = () => {
      if (this.#process !== child) return;
      this.#process = undefined;
      this.#ready = undefined;
      for (const request of this.#pending.values()) request.reject(new Error('本地 Superset MCP 已断开。'));
      this.#pending.clear();
      child.kill();
    };
    child.on('error', disconnect);
    child.on('close', disconnect);
    child.stdin.on('error', disconnect);
    this.#ready = this.#request('initialize', {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'yunti-agentic-bi', version: '1.1.0' },
    }).then(() => this.#send({ method: 'notifications/initialized' })).catch(error => {
      disconnect();
      throw error;
    });
    return this.#ready;
  }

  close() {
    this.#process?.kill();
    this.#http?.then(client => client.close()).catch(() => {});
  }

  #connectHttp() {
    if (this.#http) return this.#http;
    const client = new Client({ name: 'shulianke-agentic-bi', version: '1.1.0' });
    const secret = process.env.DATA_STUDIO_SUPERSET_MCP_JWT_SECRET;
    const key = process.env.DATA_STUDIO_SUPERSET_MCP_TOKEN;
    const address = new URL(httpMcpUrl);
    const transport = new StreamableHTTPClientTransport(address, {
      requestInit: { headers: key ? { authorization: `Bearer ${key}` } : {}, redirect: 'error' },
      ...(secret ? { fetch: (input, init) => {
        const target = new URL(input instanceof Request ? input.url : input);
        if (target.origin !== address.origin || target.pathname !== address.pathname) {
          throw new Error('报表服务请求地址无效。');
        }
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        headers.set('authorization', `Bearer ${issueServiceToken(secret)}`);
        return fetch(input, { ...init, headers, redirect: 'error' });
      } } : {}),
    });
    const clear = () => { if (this.#http === connection) this.#http = undefined; };
    client.onclose = clear;
    const connection = client.connect(transport, { timeout: 10000 }).then(() => client).catch(error => {
      clear();
      client.close().catch(() => {});
      throw error;
    });
    this.#http = connection;
    return connection;
  }

  #send(message) {
    const input = this.#process?.stdin;
    if (!input?.writable) throw new Error('本地 Superset MCP 未启动。');
    input.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  }

  #request(method, params) {
    const id = ++this.#sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('等待 Superset 响应超时。'));
      }, 35000);
      this.#pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      try { this.#send({ id, method, params }); }
      catch (error) {
        this.#pending.get(id).reject(error);
        this.#pending.delete(id);
      }
    });
  }

  async call(name, args) {
    const input = { name, arguments: args };
    let result;
    if (httpMcpUrl) {
      const connection = this.#connectHttp();
      try {
        result = await (await connection).callTool(input, undefined, { timeout: 35000 });
      } catch (error) {
        const readOnly = name === 'list_datasets' || (name === 'generate_chart' && args?.request?.save_chart === false);
        const disconnected = error.code === 404 || /\b404\b|session.*(?:expired|not found)|not connected|connection closed/i.test(error.message);
        if (!readOnly || !disconnected) throw error;
        if (this.#http === connection) {
          this.#http = undefined;
          void connection.then(client => client.close()).catch(() => {});
        }
        result = await (await this.#connectHttp()).callTool(input, undefined, { timeout: 35000 });
      }
    } else {
      await this.start();
      result = await this.#request('tools/call', input);
    }
    const message = result?.content?.find(item => item.type === 'text')?.text;
    if (result?.isError) throw new Error(message?.slice(0, 600) || 'Superset 工具执行失败。');
    if (result?.structuredContent) return result.structuredContent;
    if (message) {
      try { return JSON.parse(message); }
      catch { throw new Error('Superset 返回了无法识别的响应。'); }
    }
    throw new Error('Superset 没有返回数据。');
  }
}

export const superset = new SupersetConnection();

export function exploreLink(value) {
  if (typeof value !== 'string' || !value) return '';
  try {
    const url = new URL(value, supersetOrigin);
    return url.origin === supersetOrigin && url.pathname === '/explore/' ? url.href : '';
  } catch { return ''; }
}


const loopbackHosts = ['127.0.0.1', 'localhost'];
export const supersetFrameOrigins = (() => {
  if (process.env.DATA_STUDIO_SUPERSET_PUBLIC_URL) return [new URL(process.env.DATA_STUDIO_SUPERSET_PUBLIC_URL).origin];
  const url = new URL(supersetOrigin);
  if (!loopbackHosts.includes(url.hostname)) return [supersetOrigin];
  return loopbackHosts.map(host => {
    const alias = new URL(supersetOrigin);
    alias.hostname = host;
    return alias.origin;
  });
})();

export function nativeOriginForHost(host) {
  const hostName = host.split(':')[0];
  return supersetFrameOrigins.find(value => new URL(value).hostname === hostName) ?? supersetFrameOrigins[0];
}

export async function readSavedChart(id) {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('图表编号无效。');
  const request = { request: { identifier: id } };
  const [info, result] = await Promise.allSettled([
    superset.call('get_chart_info', request),
    superset.call('get_chart_data', { request: { ...request.request, limit: 120 } }),
  ]);
  if (info.status !== 'fulfilled' || info.value.id !== id || !info.value.viz_type) {
    throw new Error('图表库尚未返回已保存的图表。');
  }
  const { viz_type: vizType, form_data: form } = info.value;
  const data = result.status === 'fulfilled' && result.value.chart_id === id ? result.value : null;
  return {
    id, vizType, form,
    rows: Array.isArray(data?.data) ? data.data.slice(0, 120) : null, totalRows: data?.total_rows,
  };
}

export async function nativeExplore(chart, host) {
  const site = nativeOriginForHost(host);
  const savedId = chart.native?.id;
  let query;
  if (Number.isSafeInteger(savedId) && savedId > 0) {
    query = { slice: savedId };
  } else {
    const { url, error } = await superset.call('generate_explore_link', {
      request: { dataset_id: chart.datasetId, config: chart.config },
    });
    const link = exploreLink(url);
    if (!link) throw new Error(error?.message || '图表库未返回编辑草稿。');
    const formKey = new URL(link).searchParams.get('form_data_key');
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(formKey ?? '')) throw new Error('图表草稿格式不受支持。');
    query = { key: formKey };
  }
  const edit = new URL('/explore/', site);
  if (query.slice) edit.searchParams.set('slice_id', query.slice);
  else edit.searchParams.set('form_data_key', query.key);
  if (!loopbackHosts.includes(new URL(supersetOrigin).hostname) || new URL(supersetOrigin).port !== '8896') {
    return { url: edit.href };
  }
  const keyPath = process.env.DATA_STUDIO_SUPERSET_EDITOR_KEY || join(dirname(command), 'yunti-editor.key');
  const key = readFileSync(keyPath);
  if (key.length !== 32 || (statSync(keyPath).mode & 0o077)) throw new Error('本地编辑会话尚未配置。');
  const payload = Buffer.from(JSON.stringify({ ...query, origin: 'http://' + host,
    exp: Math.floor(Date.now() / 1000) + 45, nonce: randomBytes(16).toString('hex') })).toString('base64url');
  const proof = createHmac('sha256', key).update(payload).digest('hex');
  return { action: new URL('/yunti-explore/session/', site).href, ticket: payload + '.' + proof };
}
