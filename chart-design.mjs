export const visualTypes = {
  bar: '柱状图', ranked: '横向排名', line: '折线图', area: '面积图', pie: '饼图', donut: '环形图',
  scatter: '散点图', bubble: '气泡图', grouped: '分组柱状图', funnel: '漏斗图', waterfall: '瀑布图', table: '明细表',
};
export const advancedTypes = new Set(['ranked', 'donut', 'grouped', 'bubble', 'funnel', 'waterfall']);
export const restyleChartKinds = new Set(['bar', 'ranked', 'area', 'line', 'table']);
export const graphTypes = Object.keys(visualTypes).filter(kind => kind !== 'table');

export function numericValue(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  const scalar = typeof value === 'number' || /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) ? Number(value) : NaN;
  return Number.isFinite(scalar) ? scalar : null;
}

function configuration(kind, dimension, metric, axes = {}) {
  return { chart_type: 'xy', kind, x: { name: 'label', label: dimension }, y: [{ name: 'value', label: metric }], axes };
}

function distinctLabels(rows) {
  if (new Set(rows.map(row => row.label)).size === rows.length) return rows;
  return rows.map((row, index) => ({ ...row, label: row.label.slice(0, 155) + ' · ' + (index + 1) }));
}

export function projectVisual(rows, { kind, dimension, metric, secondary, sort, labelFor }) {
  if (kind === 'table') return { rows: rows.slice(0, 120), config: { chart_type: 'table',
    columns: Object.keys(rows[0] ?? {}).slice(0, 18).map(name => ({ name, label: labelFor(name) })) } };
  const paired = ['grouped', 'bubble'].includes(kind);
  let values = rows.slice(0, paired ? 60 : 120).flatMap((row, index) => {
    const label = String(row[dimension] ?? '').trim().slice(0, 175) || '第 ' + (index + 1) + ' 行';
    const value = numericValue(row[metric]);
    const second = paired ? numericValue(row[secondary]) : null;
    return value === null || (paired && second === null) ? [] : [{ label, value, ...(paired ? { second } : {}) }];
  });
  if (!values.length) throw new Error('这一组字段没有可绘制的数值。');
  values = distinctLabels(values);
  if (sort === 'ascending' || sort === 'descending') {
    values.sort((a, b) => (a.value - b.value) * (sort === 'ascending' ? 1 : -1));
  }
  const title = labelFor(metric);
  const axes = { dimension: labelFor(dimension) || '明细', metric: title };
  if (kind === 'grouped') {
    values = values.flatMap(({ label, value, second }) => [
      { label, value, series: title }, { label, value: second, series: labelFor(secondary) },
    ]);
    axes.metric = '指标值';
  } else if (kind === 'bubble') {
    values = values.map(({ label, value, second }) => ({ label, value, x: second, size: 1 }));
    Object.assign(axes, { horizontal: labelFor(secondary), size: '每行一个观测' });
  }
  if (['pie', 'donut'].includes(kind) && (values.some(row => row.value < 0) || !values.some(row => row.value > 0))) {
    throw new Error('占比图需要非负数值且合计大于零。');
  }
  return { rows: values, config: configuration(kind, axes.dimension, axes.metric, axes) };
}

const percent = (n, d) => Number.isFinite(n) && d > 0 ? Math.round((10000 * n) / d) / 100 : null;
const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);

export function demoVisual(section, rows, kind) {
  if (!rows.length) return null;
  if (section === 'overview' && kind === 'funnel' && rows.every(row => row.visits >= row.added && row.added >= 0)) {
    return { title: '访客到加企微转化漏斗', rows: [
      { label: '访客', value: total(rows, 'visits') }, { label: '新增企微', value: total(rows, 'added') },
    ], config: configuration(kind, '漏斗阶段', '人数') };
  }
  if (section === 'channels' && kind === 'bubble') {
    return { title: '渠道流量与加企微转化', rows: rows.flatMap(row => {
      const conversion = percent(row.added, row.visits);
      return conversion === null ? [] : [{ label: row.label, x: row.visits, value: conversion, size: row.added }];
    }), config: configuration(kind, '来源场景', '加企微率（%）',
      { horizontal: '访客人数', size: '新增企微人数' }) };
  }
  if (section === 'payment' && kind === 'grouped') {
    return { title: '商品首购率与复购率', rows: rows.flatMap(row => [
      { label: row.label, value: percent(row.buyers, row.fans), series: '购买人数 ÷ 新增企微用户' },
      { label: row.label, value: percent(row.repeat_buyers, row.buyers), series: '复购人数 ÷ 购买人数' },
    ].filter(point => point.value !== null)), config: configuration(kind, '来源商品', '转化率（%）') };
  }
  if (section === 'settlement' && kind === 'waterfall' &&
      rows.every(row => row.paid >= row.refund && row.refund >= 0 && Math.abs(row.paid - row.refund - row.net_paid) < 0.011)) {
    const paid = total(rows, 'paid');
    const refund = total(rows, 'refund');
    const net = total(rows, 'net_paid');
    return { title: '支付、退款到净支付', rows: [
      { label: '支付金额', value: paid, start: 0, end: paid, series: '支付' },
      { label: '退款金额', value: -refund, start: net, end: paid, series: '退款' },
      { label: '净支付', value: net, start: 0, end: net, series: '净支付' },
    ], config: configuration(kind, '结算环节', '金额（元）') };
  }
  return null;
}
