import { readFileSync } from 'node:fs';
import { charts, defaultFilters, resolveCharts, resolveFilters, summarize, visitors } from './public/ecommerce-data.js';

export const ecommerceRows = JSON.parse(readFileSync(new URL('./data/online-shoppers.json', import.meta.url), 'utf8'));

const filtersSchema = {
  type: 'object',
  description: '仅传需要调整的筛选项。null 清除该项。基准月和对比月作用于差异拆解。',
  additionalProperties: false,
  properties: {
    month: { type: ['integer', 'null'], minimum: 1, maximum: 12 },
    traffic: { type: ['integer', 'null'], minimum: 1, maximum: 20 },
    visitor: { enum: [null, ...Object.keys(visitors)] },
    weekend: { type: ['boolean', 'null'] },
    baseline: { type: 'integer', minimum: 1, maximum: 12 },
    target: { type: 'integer', minimum: 1, maximum: 12 },
  },
};
export const ecommerceTools = [
  {
    type: 'function', name: 'ecommerce_query',
    description: '查询电商样例的真实汇总。允许从当前看板范围调整筛选，返回 KPI、月度趋势、两月差异和流量组。热图明细按需返回。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: { filters: filtersSchema, includeHeatmap: { type: 'boolean' } },
    },
  },
  {
    type: 'function', name: 'ecommerce_show_charts',
    description: '让右侧 Data Studio 报表渲染指定的 ECharts 图表并按给定顺序排列。必须先用 ecommerce_query 查询同样的筛选。用相同的 filters，缺省则继承当前看板。可只保留与问题有关的图。',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['charts'],
      properties: {
        charts: { type: 'array', minItems: 1, maxItems: 4, uniqueItems: true, items: { enum: Object.keys(charts) } },
        filters: filtersSchema,
      },
    },
  },
];

export const ecommerceInstructions = [
  '你是 Data Studio 电商样例的分析助手。请一直用中文回答。',
  '必须先调用 ecommerce_query 取数，再给出数据结论。用户要看图或做分析时，调用 ecommerce_show_charts 选择与问题匹配的图并安排阅读顺序。仅解释口径等无须出图时，可以只回答。',
  '沿用本轮消息给出的当前筛选，除非用户要求改范围。多个图共享筛选。工具返回真实计数、比率和贡献，回答给结论、证据和必要的限制。差异和拆解贡献乘以 100 写成百分点。',
  '样本是 online_shoppers_intention.csv，Revenue=true 表示产生购买的会话。没有订单金额、投放费用、渠道名称、具体日期或因果证据。流量分组仅以 TrafficType 编号表示。1 月和 4 月没有样本。',
  '趋势保留 12 个月，选中月份用于 KPI 和流量排名。比较忽略月份筛选并使用基准月与对比月。热图展示月份和访客类型全量交叉，用来切换这两项。流量排名展示所有流量组，用来切换当前组。访客英文枚举 New_Visitor 新访客、Returning_Visitor 回访访客、Other 其他访客。',
  '组内转化变化与流量结构变化用两期平均权重对称拆解。只在一期有样本的组单列为单期组贡献。低样本的高转化率不宜作为优先结论。样例统计是描述性的。',
  '用简短可扫读的中文回复，结论放在最前面。通过工具更新界面。绝不生成 HTML、JavaScript、文件或图片，绝不使用其他工具。',
].join(' ');

const toolResult = (success, data) => ({ success, contentItems: [{ type: 'inputText', text: JSON.stringify(data) }] });

export function runEcommerceTool(scope, request) {
  try {
    const args = request.arguments;
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('工具参数必须是对象。');
    const filters = resolveFilters(args.filters ?? {}, scope.ecommerce.filters ?? defaultFilters);
    const key = JSON.stringify(filters);
    if (request.tool === 'ecommerce_query') {
      const { heatmap, ...summary } = summarize(ecommerceRows, filters);
      scope.ecommerce.queries.add(key);
      return toolResult(true, args.includeHeatmap === true ? { ...summary, heatmap } : summary);
    }
    if (request.tool === 'ecommerce_show_charts') {
      const selected = resolveCharts(args.charts);
      if (!scope.ecommerce.queries.has(key)) throw new Error('先用 ecommerce_query 查询同样的筛选条件。');
      scope.ecommerce.chartPlan = { charts: selected, filters };
      return toolResult(true, { charts: selected.map(id => charts[id]), filters });
    }
    throw new Error('未知的数据工具。');
  } catch (error) {
    return toolResult(false, { error: error.message });
  }
}
