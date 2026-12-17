import { createHmac, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { setTimeout as pause } from 'node:timers/promises';
import { supersetOrigin } from './superset.mjs';
import { merchantDimensionOptions, merchantIds, merchants, sections } from './access.mjs';
import { bookStages, fieldCatalog, valueTables, groupMetrics, platformKeys } from './report-fields.mjs';

const secret = process.env.DATA_STUDIO_SUPERSET_MCP_JWT_SECRET;
const gatewayKey = secret && createHmac('sha256', secret).update('shulianke-report-gateway-v1').digest('hex');
const gatewayHeader = 'x-shulianke-report-gateway';
const error = (status, message) => Object.assign(new Error(message), { status });
const temporaryReportStatuses = new Set([429, 502, 503, 504]);

async function readFromReport(url, options) {
  const delays = [0, 500, 1500, 3500, 6000];
  for (const [attempt, delay] of delays.entries()) {
    if (delay) {
      try { await pause(delay + Math.random() * 250, undefined, { signal: options.signal }); }
      catch { return null; }
    }
    const response = await fetch(url, options).catch(() => null);
    if (attempt === delays.length - 1 || options.signal?.aborted ||
        response && !temporaryReportStatuses.has(response.status)) return response;
    await response?.body?.cancel().catch(() => {});
  }
}

export function nativeRoute(path, method) {
  if (path === '/api/v1/chart/data' || /^\/api\/v1\/dashboard\/\d+\/filter_state(?:\/[A-Za-z0-9_-]+)?\/?$/.test(path)) {
    return ['GET', 'POST', 'PUT'].includes(method);
  }
  return method === 'GET' && (
    /^\/(?:static|yunti-operations|yunti-explore)\//.test(path) ||
    /^\/superset\/(?:language_pack\/zh|dashboard\/yunti-ops-(?:bawan)?(?:overview|traffic|funnel|payment|settlement)|explore_json)\/?$/.test(path) ||
    /^\/api\/v1\/(?:security\/csrf_token|chart\/\d+|dashboard\/(?:\d+|yunti-ops-(?:bawan)?(?:overview|traffic|funnel|payment|settlement))(?:\/(?:charts|datasets))?|dataset\/\d+|explore)\/?$/.test(path) ||
    path === '/explore/'
  );
}

function cookieValue(req, name) {
  return (req.headers.cookie || '').split(';').map(item => item.trim())
    .find(item => item.startsWith(name + '='))?.slice(name.length + 1);
}

const editorProof = value => createHmac('sha256', gatewayKey).update('chart-editor:' + value).digest('hex');

export const chartViewPrefix = id => '/native-chart/view/' + id;

export function chartEditorCookie(scope, secure, viewId) {
  const encoded = Buffer.from(JSON.stringify(scope)).toString('base64url');
  const name = viewId ? 'bookln_chart_view' : 'bookln_chart_editor';
  const path = viewId ? chartViewPrefix(viewId) + '/' : '/';
  return name + '=' + encoded + '.' + editorProof(encoded) +
    '; Path=' + path + '; HttpOnly; SameSite=Lax; Max-Age=1800' + (secure ? '; Secure' : '');
}

export function chartEditorScope(req, account, viewId) {
  const value = cookieValue(req, viewId ? 'bookln_chart_view' : 'bookln_chart_editor');
  const match = /^([A-Za-z0-9_-]{1,1800})\.([a-f0-9]{64})$/.exec(value ?? '');
  if (!account || !gatewayKey || !match ||
      !timingSafeEqual(Buffer.from(match[2], 'hex'), Buffer.from(editorProof(match[1]), 'hex'))) {
    throw error(403, '请从当前账号的报表打开原生图表编辑器。');
  }
  const scope = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8'));
  if (scope.account !== account.id || scope.revision !== account.revision) throw error(403, '此编辑会话属于其他账号。');
  if (scope.viewId !== viewId) throw error(403, '此图表会话不适用当前页面。');
  if (scope.expires <= Math.floor(Date.now() / 1000)) throw error(410, '图表编辑会话已到期，请重新打开。');
  return scope;
}

export async function nativeEditorCommand(name, input) {
  if (!gatewayKey) throw error(503, '原生图表编辑服务未配置。');
  const request = input.readOnly ? readFromReport : fetch;
  const response = await request(new URL('/shulianke/explore-' + name, supersetOrigin), {
    method: 'POST', headers: { [gatewayHeader]: gatewayKey, 'content-type': 'application/json' },
    body: JSON.stringify(input), redirect: 'error', signal: AbortSignal.timeout(20000),
  }).catch(() => null);
  if (!response?.ok) {
    console.warn('Superset Explore request failed:', name, response?.status ?? 'unreachable');
    throw error(response?.status === 410 ? 410 : 502, response?.status === 410
      ? '原生编辑会话已到期，请重新打开。' : '图表编辑器暂不可用，请重试。');
  }
  return response.json();
}

export async function forwardNative(req, res, url, readRequest, editor) {
  if (!gatewayKey) throw error(503, '报表连接未配置。');
  // Only pass Superset's own session cookie. The BI login stays on this service.
  const cookie = cookieValue(req, editor ? 'bookln_explore_flask' : 'session');
  const prefix = editor?.viewId ? chartViewPrefix(editor.viewId) : '/native-chart';
  const headers = { [gatewayHeader]: gatewayKey };
  if (cookie) headers.cookie = 'session=' + cookie;
  if (editor) headers['x-shulianke-explore'] = editor.syncId.replaceAll('-', '');
  for (const name of ['accept', 'content-type', 'x-csrftoken', 'sec-fetch-dest']) {
    if (req.headers[name]) headers[name] = req.headers[name];
  }
  // The workspace checks the browser Origin on writes. The embedded document
  // can omit Referer under the site's no-referrer policy.
  if (req.headers.referer || (editor && req.method !== 'GET' && req.headers.origin)) {
    headers.referer = supersetOrigin + '/';
  }
  if (req.headers.origin) headers.origin = supersetOrigin;
  const target = new URL(supersetOrigin);
  target.pathname = url.pathname;
  target.search = url.search;
  const readOnly = req.method === 'GET' || (req.method === 'POST' &&
    [prefix + '/api/v1/chart/data', '/api/v1/chart/data'].includes(target.pathname.replace(/\/$/, '')));
  const fetchReport = readOnly ? readFromReport : fetch;
  const upstream = await fetchReport(target, {
    method: req.method, headers, redirect: 'manual', signal: AbortSignal.timeout(45000),
    ...(req.method !== 'GET' ? { body: await readRequest(req, 1024 * 1024) } : {}),
  }).catch(() => null);
  if (!upstream) throw error(502, '报表服务暂时无法连接。');
  for (const name of ['content-type', 'content-security-policy', 'x-frame-options', 'content-disposition', 'vary']) {
    if (upstream.headers.has(name)) res.setHeader(name, upstream.headers.get(name));
  }
  if (upstream.ok && /^\/static\/assets\/(?:[^/]+\.)?[a-f0-9]{16,}\.[a-z.\d]+$/i.test(target.pathname)) {
    res.setHeader('cache-control', 'private, max-age=86400, immutable');
  }
  if (!upstream.headers.has('content-security-policy')) res.removeHeader('content-security-policy');
  let cookies = upstream.headers.getSetCookie().filter(value => value.startsWith('session=') && !/;\s*domain=/i.test(value));
  if (editor) cookies = cookies.map(value => value.replace(/^session=/, 'bookln_explore_flask=')
    .replace(/;\s*path=[^;]*/i, '') + '; Path=' + (editor.viewId ? prefix + '/' : prefix));
  if (cookies.length) res.setHeader('set-cookie', cookies);
  if (upstream.headers.has('location')) {
    const location = new URL(upstream.headers.get('location'), target);
    if (location.origin !== target.origin) throw error(502, '报表跳转地址不可用。');
    if (editor && !location.pathname.startsWith(prefix + '/')) throw error(502, '图表会话需要重新打开。');
    res.setHeader('location', location.pathname + location.search);
  }
  res.writeHead(upstream.status);
  if (!upstream.body) return res.end();
  const stream = Readable.fromWeb(upstream.body);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

function dateValue(input) {
  if (input == null || input === '') return null;
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input)) throw error(400, '请选择有效的日期。');
  const value = new Date(input + 'T00:00:00Z');
  if (Number.isNaN(+value) || value.toISOString().slice(0, 10) !== input) throw error(400, '请选择有效的日期。');
  return input;
}

function grants(account, section) {
  if (!account.sections.includes(section)) throw error(403, '此账号没有这个数据模块的权限。');
  return account.fields?.[section];
}

function ownedColumns(object, keys) {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(object, key)).map(key => [key, object[key]]));
}

function reportScope(account, input, section) {
  const products = account.rowGrants?.[section];
  const available = merchantIds(account, section);
  const selection = input.merchant ? [input.merchant] : available;
  if (!selection.length || selection.some(id => !available.includes(id) || !Object.hasOwn(merchants, id))) {
    throw error(403, '此账号没有查询所选商家的权限。');
  }
  return { selection, products: products && Object.fromEntries(selection.map(id => [merchants[id], products[id]])) };
}

function assertScopedResponse(data, products) {
  if (products && data.rowScopeApplied !== true) throw error(502, '商家与商品范围暂不可用，请稍后重试。');
}

export async function merchantProductOptions() {
  if (!gatewayKey) throw error(503, '报表连接未配置。');
  const response = await readFromReport(new URL('/shulianke/merchant-products', supersetOrigin), {
    headers: { [gatewayHeader]: gatewayKey }, redirect: 'error', signal: AbortSignal.timeout(16000),
  });
  if (!response?.ok) throw error(502, '暂时无法读取商家和商品的对应关系。');
  return response.json();
}

function selectedTeam(input) {
  const team = input.team ?? 'shulianke';
  if (!['shulianke', 'bawan'].includes(team)) throw error(400, '请选择有效的团队。');
  return team;
}

export async function scopedMetrics(account, input) {
  if (!gatewayKey) throw error(503, '报表连接未配置。');
  let fields = grants(account, input.section);
  if (input.section === 'payment') return paymentMetrics(account, input);
  const { selection, products } = reportScope(account, input, input.section);
  const group = input.group ?? '';
  if (group && !Object.hasOwn(fieldCatalog[input.section].dimensions, group)) throw error(400, '请选择支持的分组。');
  if ((group && !fields?.includes(group)) || (input.merchant && !fields?.includes('merchant'))) {
    throw error(403, '未获授权的查看维度。');
  }
  if (input.team && input.team !== 'shulianke') throw error(400, '仅产值明细支持切换团队。');
  if (input.section === 'channels' && (account.role === 'merchant' || products || input.merchant ||
      selection.length !== Object.keys(merchants).length)) {
    fields = fields.filter(key => !platformKeys.includes(key));
  }
  const showMerchants = fields.includes('merchant');
  fields = groupMetrics(input.section, fields, group);
  if (!fields.some(key => Object.hasOwn(fieldCatalog[input.section].metrics, key))) {
    throw error(400, '此维度与已授权指标不匹配，请更换查看维度。');
  }
  const start = dateValue(input.start);
  const end = dateValue(input.end);
  if (start && end && start > end) throw error(400, '开始日期需早于或等于结束日期。');
  const response = await readFromReport(new URL('/shulianke/scoped-metrics', supersetOrigin), {
    method: 'POST', headers: { [gatewayHeader]: gatewayKey, 'content-type': 'application/json' },
    body: JSON.stringify({ team: 'shulianke', merchants: selection, section: input.section, group, start, end, fields, rowProducts: products }),
    redirect: 'error', signal: AbortSignal.timeout(18000),
  });
  if (!response?.ok) throw error(502, '授权范围内的数据暂时无法读取。');
  const data = await response.json();
  assertScopedResponse(data, products);
  const metrics = data.metrics.filter(metric => fields?.includes(metric.id));
  if (!metrics.length) throw error(502, '报表服务暂未返回所选指标，请稍后重试。');
  const keys = metrics.map(metric => metric.id);
  return {
    source: data.source, dataType: data.dataType, start: data.start, end: data.end, group: data.group,
    merchants: showMerchants ? data.merchants : [],
    summary: ownedColumns(data.summary, keys), metrics,
    rows: data.rows.map(row => ownedColumns(row, ['label', ...keys])),
    ...(data.bookFunnel && bookStages.every(stage => keys.includes(stage)) ? { bookFunnel: data.bookFunnel } : {}),
  };
}

function permittedValueTables(data, fields) {
  return Object.entries(valueTables).flatMap(([id, { label, dimensions = {}, requires }]) => {
    const dataset = data[id];
    if (!dataset) return [];
    const rows = Array.isArray(dataset) ? dataset : [dataset];
    if (!rows.length || (requires && !fields.includes(requires))) return [];
    const names = [...new Set(rows.flatMap(Object.keys))].filter(key => fields.includes(key));
    const catalogue = fieldCatalog.payment;
    const metrics = names.filter(key => Object.hasOwn(catalogue.metrics, key));
    if (!metrics.length) return [];
    const columns = names.map(id => ({ id, label: data.labels[id]?.[0] ?? dimensions[id] ?? catalogue.metrics[id],
      format: data.labels[id]?.[1] }));
    return [{ id, label, columns, rows: rows.map(row => ownedColumns(row, names)) }];
  });
}

export async function productionValueReport(account, input) {
  if (!gatewayKey) throw error(503, '报表连接未配置。');
  const fields = grants(account, 'payment');
  const { selection, products } = reportScope(account, input, 'payment');
  if (input.merchant && !fields?.includes('merchant')) throw error(403, '未获授权的查看维度。');
  const team = selectedTeam({ team: input.team ?? (fields.includes('team_shulianke') ? 'shulianke' : 'bawan') });
  if (!fields.includes('team_' + team)) throw error(403, '未获授权的团队。');
  const grain = input.grain ?? 'auto';
  if (!['auto', 'day', 'week', 'month'].includes(grain)) throw error(400, '请选择有效的收入粒度。');
  const mode = input.mode ?? 'calendar';
  const start = dateValue(input.start);
  const end = dateValue(input.end);
  const days = input.days === undefined || input.days === '' ? 0 : Number(input.days);
  const grade = input.grade ?? '';
  const product = input.product ?? '';
  const lead = input.lead_product ?? '';
  const canSeeSources = fields.includes('merchant') && fields.includes('lead_product');
  if (lead && !canSeeSources) throw error(403, '未获授权的引流商品。');
  if ((grade && !fields?.includes('grade')) || (product && !fields?.includes('product'))) {
    throw error(403, '未获授权的查看维度。');
  }
  if (!['calendar', 'cohort'].includes(mode) || (start && end && start > end) ||
      !Number.isInteger(days) || days < 0 || days > 36500 || typeof grade !== 'string' || typeof product !== 'string' || grade.length > 24 || product.length > 120 ||
      typeof lead !== 'string' || lead.length > 150) {
    throw error(400, '请检查日期范围、观察周期、年级和商品。');
  }
  const response = await readFromReport(new URL('/shulianke/production-value', supersetOrigin), {
    method: 'POST', headers: { [gatewayHeader]: gatewayKey, 'content-type': 'application/json' },
    body: JSON.stringify({ team, grain, merchants: selection, mode, start, end, days: mode === 'cohort' ? days : 0, grade, product, lead_product: lead, rowProducts: products }),
    redirect: 'error', signal: AbortSignal.timeout(22000),
  });
  if (response?.status === 400) throw error(400, '请选择报表支持的年级和商品。');
  if (!response?.ok) throw error(502, '产值明细暂时无法读取，请重试。');
  const data = await response.json();
  assertScopedResponse(data, products);
  if (!canSeeSources) {
    delete data.sources;
    delete data.leadProducts;
    if (data.columns) delete data.columns.sources;
  }
  if (team === 'bawan') {
    if (data.sources) {
      data.columns.sources = data.columns.sources.filter(key => !key.startsWith('live_'));
      data.sources = data.sources.map(row => ownedColumns(row, ['merchant', 'lead_product', ...data.columns.sources]));
    }
    for (const key of ['live', 'liveProducts', 'liveFunnel']) delete data[key];
    data.columns.productsSold = data.columns.productsSold.filter(key => key !== 'live_gmv');
    for (const product of data.productsSold) delete product.live_gmv;
  }
  if (!account.granular) return data;
  const trends = fields.includes('value_period') && data.periods ?
    ['value_per_fan', 'rebate_total'].filter(k => fields.includes(k)) : [];
  return {
    ...(trends.length && {
      periods: Object.fromEntries(Object.entries(data.periods).map(([period, rows]) =>
        [period, rows.map(row => ownedColumns(row, ['income_period', ...trends]))])),
      automaticPeriod: data.automaticPeriod, labels: ownedColumns(data.labels, trends),
      summary: ownedColumns(data.summary, trends),
    }),
    limited: true, coverage: data.coverage, tables: permittedValueTables(data, fields),
    grades: fields.includes('grade') ? data.grades : null,
    leadProducts: data.leadProducts,
    products: fields.includes('product') ? data.products : null,
  };
}

async function paymentMetrics(account, input) {
  if (input.group && !['day', 'week', 'month'].includes(input.group)) throw error(400, '请选择日、周、月或产值表格。');
  const fields = grants(account, 'payment');
  const id = input.table ?? (input.group === 'month' ? 'months' : 'summary');
  if (input.table && input.group && input.table !== 'trend' && !(input.table === 'months' && input.group === 'month')) {
    throw error(400, '产值表格与周期不匹配。');
  }
  if (input.table === 'months' && !fields.includes('value_month')) throw error(403, '未获授权的月份。');
  if (!Object.hasOwn(valueTables, id) && !(input.group && id === 'trend')) throw error(400, '请选择有效的产值明细栏目。');
  if (input.group && (input.group !== 'month' || !fields.includes('value_month') || input.table === 'trend')) {
    if (!fields.includes('value_period')) throw error(403, '未获授权的趋势周期。');
    const data = await productionValueReport({ ...account, granular: true }, input);
    if (!data.periods) throw error(403, '未获授权的趋势指标。');
    return { source: '产值明细 · 趋势', group: input.group, summary: data.summary,
      metrics: Object.entries(data.labels).map(([id, [label]]) => ({ id, label })),
      rows: data.periods[input.group].map(({ income_period: label, ...row }) => ({ label, ...row })) };
  }
  const data = await productionValueReport({ ...account, granular: true }, input);
  const table = data.tables.find(table => table.id === id);
  if (!table) throw error(403, '此栏目没有获授权的指标。');
  const dimensions = valueTables[id].dimensions ?? {};
  const labelKeys = Object.keys(dimensions).filter(key => table.columns.some(column => column.id === key));
  if (id !== 'sources') labelKeys.splice(1);
  const metrics = table.columns.filter(column => Object.hasOwn(fieldCatalog.payment.metrics, column.id));
  const [from, to] = data.coverage;
  return {
    source: sections.payment + ' · ' + table.label, dataType: '演示数据', merchants: [],
    start: input.start || from, end: input.end || to, metrics, group: labelKeys.map(key => dimensions[key]).join(' · ') || null,
    summary: labelKeys.length ? {} : table.rows[0] ?? {},
    rows: labelKeys.length ? table.rows.map(row => ({ label: labelKeys.map(key => row[key]).join(' · '), ...row })) : [],
    columns: table.columns,
  };
}

export async function scopedChart(input) {
  if (!gatewayKey) throw error(503, '报表连接未配置。');
  const response = await readFromReport(new URL('/shulianke/scoped-chart', supersetOrigin), {
    method: 'POST', headers: { [gatewayHeader]: gatewayKey, 'content-type': 'application/json' },
    body: JSON.stringify(input), redirect: 'error', signal: AbortSignal.timeout(16000),
  });
  if (!response?.ok) {
    console.warn('Superset scoped chart request failed:', response?.status ?? 'unreachable');
    throw error(502, '暂时无法生成图表，请重试。');
  }
  return response.json();
}

export const scopedBrainTools = [{
  type: 'function', name: 'studio_scoped_metrics',
  description: '查询此账号获授权经营数据的汇总或分组，返回真实数字和可用于生成报表的 chartRef。',
  inputSchema: {
    type: 'object',
    properties: {
      section: { type: 'string', enum: Object.keys(sections) },
      merchant: { type: 'string', description: '只在用户指定一家商家时提供该商家 ID，否则省略。' },
      group: { type: 'string', enum: [
        ...new Set(Object.entries(fieldCatalog).flatMap(([id, catalog]) =>
          id === 'payment' ? ['month'] : Object.keys(catalog.dimensions))),
      ] },
      table: { type: 'string', enum: Object.keys(valueTables), description: '仅用于产值明细；默认成交概览。' },
      grade: { type: 'string', description: '产值明细可选，获授权时可按年级查询。' },
      lead_product: { type: 'string', description: '产值明细可选，获授权时可按引流商品查询。' },
      product: { type: 'string', description: '产值明细可选，获授权时可按在售商品查询。' },
      start: { type: 'string', description: '归因开始日期 YYYY-MM-DD' },
      end: { type: 'string', description: '归因结束日期 YYYY-MM-DD' },
      metric: { type: 'string', description: '需要绘图时，从授权查询返回的 metrics 中选择一个指标 ID' },
      chart: { type: 'string', enum: ['bar', 'line', 'area', 'pie', 'scatter', 'ranked', 'donut'] },
    },
    required: ['section'],
    additionalProperties: false,
  },
}];

export function scopeInstructions(account) {
  return '你是书链客经营数据顾问，用中文自然回答。查询数据时只调用 studio_scoped_metrics，用户指定商家时必须精确匹配授权名单，' +
    '无权限时说明当前账号无权查询。回答数据时交代这是演示数据和归因日期，不编造。分析报表使用 studio_present 和查询返回的 chartRef。' +
    '获授权模块与栏目：' + Object.entries(account.fields).map(([key, fields]) => {
      const merchants = Object.entries(merchantDimensionOptions(account, key)).map(([id, label]) => label + '＝' + id);
      return sections[key] + '（' + fields.map(id => fieldCatalog[key].metrics[id] ?? fieldCatalog[key].dimensions[id]).join('、') +
        (merchants.length ? '，商家 ' + merchants.join('、') : '') + '）';
    }    ).join('；') + '。产值明细默认查成交概览，查看其它内容时指定 table。';
}
