import { graphTypes } from './chart-design.mjs';

const chartKind = { enum: [...graphTypes, null] };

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
      kind: chartKind,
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
  return {
    layout: value.layout,
    resumeIndex: Number.isSafeInteger(value.resumeIndex) && value.resumeIndex >= 0 ? value.resumeIndex : null,
    analysis: value.analysis === 'conversion' ? 'conversion' : 'general',
    kind: visualPlanTool.inputSchema.properties.kind.enum.includes(value.kind) ? value.kind : null,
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
    lines.push('**分成与结算** · 支付 ¥' + number.format(paid) + '，退款 ¥' + number.format(refund) +
      '（金额退款率 ' + rate(refund, paid) + '），净支付 ¥' + number.format(net_paid) +
      '，商家分成 ¥' + number.format(merchant_share) + '。' + (top ? '先核查「' + top.label + '」的退款原因，金额退款率为 ' +
        rate(top.refund, top.paid) + '。' : ''));
  }
  lines.push('各表按各自分母计算。按来源场景和按商品的汇总缺少逐单连接键，适合分别定位问题。实验观察加企微率、购买率、复购率和金额退款率，结合样本人数判断变化。');
  return lines.join('\n\n');
}
