import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { merchantDimensionOptions } from './access.mjs';
import { allowedDimensions, fieldCatalog, intersectFields, valueTables } from './report-fields.mjs';
import { scopedMetrics } from './report-gateway.mjs';

const properties = {
  section: { type: 'string', enum: Object.keys(fieldCatalog) },
  merchant: { type: 'string', description: '可选商家 ID，见 list_data 中获授权商家。' },
  start: { type: 'string', description: 'YYYY-MM-DD，含当天' },
  end: { type: 'string', description: 'YYYY-MM-DD，含当天' },
  group: { type: 'string', enum: [
    ...new Set(Object.entries(fieldCatalog).flatMap(([id, catalog]) =>
      id === 'payment' ? ['day', 'week', 'month'] : Object.keys(catalog.dimensions))),
  ] },
  team: { type: 'string', enum: ['shulianke', 'bawan'], description: '仅产值明细，限已授权团队。' },
  table: { type: 'string', enum: [...Object.keys(valueTables), 'trend'], description: '产值明细栏目，见 list_data。' },
  mode: { type: 'string', enum: ['calendar', 'cohort'], description: '产值明细：经营日期或进粉日期。' },
  days: { type: 'integer', minimum: 0, maximum: 36500, description: '按进粉日期查看的观察天数。' },
  grade: { type: 'string', description: '在获得年级权限时筛选产值明细。' },
  lead_product: { type: 'string', description: '按获授权的商家引流商品筛选产值明细。' },
  product: { type: 'string', description: '按获授权的在售商品筛选产值明细。' },
};
const tools = [
  { name: 'list_data', description: '列出这把 Key 当前可查询的演示数据模块、指标和查看维度。',
    inputSchema: { type: 'object', additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'query_data', description: '只读查询选定模块的经营指标和分组。结果可用于分析和生成报告。',
    inputSchema: { type: 'object', properties, required: ['section'], additionalProperties: false },
    annotations: { readOnlyHint: true } },
];
const reply = data => ({ structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] });
const failure = text => ({ isError: true, content: [{ type: 'text', text }] });

function listData(account, fields) {
  return {
    dataType: '演示数据',
    modules: Object.entries(fields).map(([id, keys]) => {
      const catalog = fieldCatalog[id];
      const entries = group => Object.entries(group).filter(([key]) => keys.includes(key))
        .map(([id, label]) => ({ id, label }));
      const merchants = merchantDimensionOptions(account, id, keys);
      return { id, label: catalog.label, metrics: entries(catalog.metrics), dimensions: entries(allowedDimensions(id, keys)),
        ...(Object.keys(merchants).length && { merchants }),
        ...(id === 'payment' && { teams: entries(catalog.teams).map(t => ({ ...t, id: t.id.slice(5) })),
          tables: [...Object.entries(valueTables).filter(([, table]) => table.metrics.some(k => keys.includes(k)) &&
            (!table.requires || keys.includes(table.requires))).map(([id, table]) => ({ id, label: table.label })),
            ...(keys.includes('value_period') ? [{ id: 'trend', label: '单粉产值与返点趋势（按 day / week / month 分组）' }] : [])] }) };
    }),
  };
}

export async function serveAccountMcp(req, res, access, origin, readJson, sendJson) {
  if (req.headers.origin !== undefined && req.headers.origin !== origin) {
    return sendJson(res, 403, { error: '无效的请求来源。' });
  }
  const token = /^Bearer (blbi_[A-Za-z0-9_-]{43})$/i.exec(req.headers.authorization ?? '')?.[1];
  const identity = await access.mcpIdentity(token);
  if (!identity) {
    res.setHeader('www-authenticate', 'Bearer realm="shulianke-bi"');
    return sendJson(res, 401, { error: 'MCP Key 无效或已撤销。' });
  }
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return sendJson(res, 405, { error: '此端点支持 Streamable HTTP POST。' });
  }
  const body = await readJson(req, 16384);
  const { account, fields: keyScope } = identity;
  const fields = intersectFields(account.fields, keyScope);
  const server = new Server({ name: 'shulianke-bi', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params: { name, arguments: input = {} } }) => {
    if (name === 'list_data') return reply(listData(account, fields));
    if (name !== 'query_data') return failure('请选择有效的数据工具。');
    if (Object.keys(input).some(key => !Object.hasOwn(properties, key) ||
        typeof input[key] !== (key === 'days' ? 'number' : 'string')) ||
        (input.section !== 'payment' && ['team', 'table', 'mode', 'days', 'grade', 'lead_product', 'product'].some(key => Object.hasOwn(input, key)))) {
      return failure('请检查查询参数。');
    }
    try {
      const data = await scopedMetrics({ ...account, fields, sections: Object.keys(fields), granular: true }, input);
      const current = await access.mcpIdentity(token);
      if (current?.keyId !== identity.keyId || current.account.revision !== account.revision) {
        return failure('权限已变化，请检查 Key 并重新查询。');
      }
      return reply(data);
    } catch (error) {
      return failure(error.status ? error.message : '查询暂时失败，请稍后重试。');
    }
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { void server.close(); });
  await server.connect(transport);
  return transport.handleRequest(req, res, body);
}
