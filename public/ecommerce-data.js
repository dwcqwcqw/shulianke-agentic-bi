// The demo uses counts aggregated from online_shoppers_intention.csv.
// Row order: month, TrafficType, VisitorType, Weekend, sessions, purchasing sessions.
export const months = Array.from({ length: 12 }, (_, i) => i + 1);
export const observedMonths = months.filter(month => month !== 1 && month !== 4);
export const trafficTypes = Array.from({ length: 20 }, (_, i) => i + 1);
export const visitors = { New_Visitor: '新访客', Returning_Visitor: '回访访客', Other: '其他访客' };
export const charts = { trend: '月度转化趋势', waterfall: '转化率差异拆解', heatmap: '月份 × 访客', traffic: '流量组表现' };
export const defaultFilters = { month: null, traffic: null, visitor: null, weekend: null, baseline: 5, target: 11 };
export const defaultCharts = Object.keys(charts);

const options = {
  month: [null, ...months], traffic: [null, ...trafficTypes], visitor: [null, ...Object.keys(visitors)],
  weekend: [null, false, true], baseline: observedMonths, target: observedMonths,
};

export function resolveFilters(patch, base = defaultFilters) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('筛选条件必须是对象。');
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(options, key) || !options[key].includes(value)) throw new Error('无效的筛选项 ' + key);
  }
  const result = { ...base, ...patch };
  if (result.baseline === result.target) throw new Error('基准月与对比月必须不同。');
  return result;
}

export function resolveCharts(value) {
  if (!Array.isArray(value) || !value.length || value.length > defaultCharts.length ||
      new Set(value).size !== value.length || value.some(id => typeof id !== 'string' || !Object.hasOwn(charts, id))) {
    throw new Error('请选择 1 至 4 种不同的图表。');
  }
  return value;
}

function stats(rows) {
  let sessions = 0;
  let purchases = 0;
  for (const row of rows) {
    sessions += row[4];
    purchases += row[5];
  }
  return { sessions, purchases, rate: sessions ? purchases / sessions : null };
}

function matching(rows, filters, omit = []) {
  const keys = ['month', 'traffic', 'visitor', 'weekend'];
  return rows.filter(row => keys.every((key, index) => filters[key] === null || omit.includes(key) || row[index] === filters[key]));
}

export function summarize(rows, filters) {
  const context = matching(rows, filters, ['month']);
  const baseline = context.filter(row => row[0] === filters.baseline);
  const target = context.filter(row => row[0] === filters.target);
  const before = stats(baseline);
  const after = stats(target);
  const groups = trafficTypes.map(traffic => ({
    traffic,
    before: stats(baseline.filter(row => row[1] === traffic)),
    after: stats(target.filter(row => row[1] === traffic)),
  })).filter(group => group.before.sessions || group.after.sessions);
  let within = 0;
  let mix = 0;
  let oneSided = 0;
  if (before.sessions && after.sessions) {
    for (const group of groups) {
      const { before: a, after: b } = group;
      const wa = a.sessions / before.sessions;
      const wb = b.sessions / after.sessions;
      if (a.rate === null || b.rate === null) {
        group.oneSided = wb * (b.rate ?? 0) - wa * (a.rate ?? 0);
        oneSided += group.oneSided;
      } else {
        group.within = (wa + wb) * (b.rate - a.rate) / 2;
        group.mix = (wb - wa) * (a.rate + b.rate) / 2;
        within += group.within;
        mix += group.mix;
      }
    }
  }
  const trafficContext = matching(rows, filters, ['traffic']);
  const visitorContext = matching(rows, filters, ['month', 'visitor']);
  return {
    filters,
    kpi: stats(matching(rows, filters)),
    trend: months.map(month => ({ month, ...stats(context.filter(row => row[0] === month)) })),
    comparison: { before, after, delta: before.sessions && after.sessions ? after.rate - before.rate : null, within, mix, oneSided, groups },
    traffic: trafficTypes.map(traffic => ({ traffic, ...stats(trafficContext.filter(row => row[1] === traffic)) })).filter(group => group.sessions),
    heatmap: Object.keys(visitors).flatMap(visitor => months.map(month => ({
      visitor, month, ...stats(visitorContext.filter(row => row[0] === month && row[2] === visitor)),
    }))),
  };
}
