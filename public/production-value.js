import { renderEngine } from './ecommerce-view.js';
import { showLoading } from './watch-spinner.js';

const palette = ['#5c4bdd', '#168e7f', '#266add', '#148aa8', '#5d9845', '#333d91',
  '#4f9ce3', '#55ab91', '#9267d9', '#73bae4', '#30577c', '#8cad5e'];
const [violet, teal, blue, cyan, green, indigo] = palette;
const conversionColors = [violet, blue, indigo, '#6879a8', cyan, teal, green];
const funnelGradients = [
  ['#4834d8', '#9575ff'], ['#1658d8', '#43aaff'], ['#087db4', '#40ccee'],
  ['#08766e', '#45ddc4'], ['#3a7d48', '#8bcf76'],
];
const heatmapColors = ['#f4fad4', '#d7f1ac', '#a9e3af', '#82cdbb', '#63c1bf',
  '#1fa8c9', '#2367ac', '#2a2d84', '#251354', '#050415'];
const compactNumber = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat('zh-CN');
const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function formatter(value, format) {
  if (value == null) return '—';
  if (format === '.1%') return percent.format(value);
  if (format === ',.2f') return money.format(value);
  if (typeof value === 'number') return integer.format(value);
  return value;
}

function select(name, options) {
  const input = node('select');
  input.name = name;
  for (const [value, label] of options) {
    const option = node('option', label);
    option.value = value;
    input.append(option);
  }
  return input;
}

function field(label, input) {
  const wrapper = node('label', label);
  input.setAttribute('aria-label', label);
  wrapper.append(input);
  return wrapper;
}

function details(data, group, dimensions) {
  const rows = data[group];
  if (!rows.length) return node('p', '所选范围内暂无记录。', 'access-status');
  const table = node('table', undefined, 'access-table');
  const keys = [...Object.keys(dimensions), ...data.columns[group]];
  const header = table.createTHead().insertRow();
  for (const key of keys) {
    const cell = node('th', dimensions[key] ?? data.labels[key][0]);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const key of keys) line.insertCell().textContent = formatter(row[key], data.labels[key]?.[1]);
  }
  const scroll = node('div', undefined, 'access-table-scroll');
  if (keys.includes('lead_product')) scroll.classList.add('value-source-scroll');
  scroll.tabIndex = 0;
  scroll.append(table);
  return scroll;
}

function drawPlot(wrapper, options, period) {
  const chart = window.echarts.init(wrapper);
  const draw = () => chart.setOption({ color: palette, ...(period ? options() : options) }, true);
  draw();
  period?.addEventListener('change', draw);
  const resize = new ResizeObserver(() => {
    if (wrapper.clientWidth) chart.resize();
  });
  resize.observe(wrapper);
  return () => { period?.removeEventListener('change', draw); resize.disconnect(); chart.dispose(); };
}

function trendOptions(data, group, dimension, metrics, { bars = false, headline } = {}) {
  if (!data[group].length) return null;
  const format = data.labels[metrics[0]][1];
  return {
    ...(headline ? { title: { text: headline, top: 3, left: 12,
      textStyle: { fontSize: 21, fontWeight: 650, color: '#26344a' } } } : {}),
    grid: { left: 13, right: 18, top: headline ? 54 : metrics.length > 1 ? 40 : 22, bottom: 12, containLabel: true },
    legend: { show: metrics.length > 1, top: 0 },
    tooltip: { trigger: 'axis', valueFormatter: value => formatter(value, format) },
    xAxis: { type: 'category', data: data[group].map(row => String(row[dimension])) },
    yAxis: { type: 'value', axisLabel: { formatter: value => formatter(value, format) } },
    series: metrics.map(key => ({
      name: data.labels[key][0], type: bars ? 'bar' : 'line', symbolSize: 5, data: data[group].map(row => row[key]),
      ...(headline ? { areaStyle: { color: '#c8c2ff', opacity: .42 } } : {}),
    })),
  };
}

const liveRates = [
  ['attendance_rate', '到课率'], ['completion_rate', '完课率'],
  ['homework_rate', '完课作业提交率'], ['live_rate', '成交转化率'],
];

function barOptions(categories, series, format, { stacked = false, longLabels = false } = {}) {
  if (!categories.length || series.every(item => item.values.every(value => value == null))) return null;
  return {
    grid: { left: 8, right: stacked ? 22 : 74, top: series.length > 1 ? 40 : 16, bottom: 8, containLabel: true },
    legend: { show: series.length > 1, top: 0 },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: value => formatter(value, format) },
    xAxis: { type: 'value', min: 0, ...(format === '.1%' ? { max: 1, interval: .25 } : {}),
      axisLabel: { formatter: value => format === ',.2f' ? compactNumber.format(value) : formatter(value, format) } },
    yAxis: { type: 'category', inverse: true, data: categories,
      axisLabel: { interval: 0, ...(longLabels ? { width: 115, overflow: 'break', lineHeight: 14 } : {}) } },
    series: series.map(({ name, values }) => ({
      name, type: 'bar', ...(stacked ? { stack: '渠道' } : {}), barMaxWidth: 19, data: values,
      label: { show: !stacked, position: 'right',
        formatter: item => item.value == null ? '' : format === ',.2f' ? compactNumber.format(item.value) : formatter(item.value, format) },
      itemStyle: stacked ? {} : { borderRadius: [0, 4, 4, 0] },
    })),
  };
}

function liveRateOptions(summary) {
  const plot = barOptions(liveRates.map(([, label]) => label),
    [{ name: '转化率', values: liveRates.map(([key]) => summary[key]) }], '.1%');
  if (plot) {
    const colors = [blue, cyan, teal, green];
    plot.series[0].itemStyle.color = ({ dataIndex }) => colors[dataIndex];
  }
  return plot;
}

function wecomSummary(data) {
  const counts = { ...data.summary, ...data.wecom };
  const rows = [
    ['新增 AI 企微', 'fans', 'fans'], ['首购人数', 'first_buyers', 'fans'],
    ['复购人数', 'repeat_buyers', 'first_buyers'], ['删除率', 'deleted', 'fans'],
    ['开口率', 'opened', 'fans'], ['链接点击率', 'clicked', 'sent'], ['企微购买率', 'link_buyers', 'clicked'],
  ].map(([name, key, base]) => ({
    name, count: counts[key], base: counts[base],
    rate: counts[base] ? counts[key] / counts[base] : null,
  }));
  const plot = barOptions(rows.map(row => row.name),
    [{ name: '转化率', values: rows.map(row => row.rate ?? 0) }], '.1%');
  plot.grid.right = 106;
  delete plot.xAxis.max;
  delete plot.xAxis.interval;
  plot.series[0].itemStyle.color = ({ dataIndex }) => conversionColors[dataIndex];
  const label = row => integer.format(row.count) + ' 人 · ' + formatter(row.rate, '.1%');
  plot.series[0].label.formatter = ({ dataIndex }) => label(rows[dataIndex]);
  plot.tooltip = { trigger: 'axis', axisPointer: { type: 'none' }, confine: true, renderMode: 'richText',
    formatter: ([item]) => {
      const row = rows[item.dataIndex];
      if (row.name === '新增 AI 企微') {
        return '筛选范围内新增的 AI 企微用户，按人去重。\n作为首购率、删除率和开口率的计算基数。';
      }
      const formula = data.wecomCalculations?.[row.name];
      if (!formula) return row.name;
      const heading = formula.rate + ' = ' + formula.numerator + ' ÷ ' + formula.denominator;
      const result = row.base
        ? integer.format(row.count) + ' 人 ÷ ' + integer.format(row.base) + ' 人 = ' + formatter(row.rate, '.1%')
        : '分母为 0 人，当前范围无法计算。';
      return heading + '\n' + result +
        (formula.rate === '复购率' ? '\n复购指首次买到第二种不同商品。' : '');
    } };
  return plot;
}

function channelComparison(data) {
  const channels = data.live ? ['企微', '直播'] : ['企微'];
  const counts = [data.wecom.wecom_buyers, data.live?.live_buyers];
  const plot = barOptions(channels, [
    { name: '成交金额', values: [data.wecom.wecom_gmv, data.live?.live_gmv].slice(0, channels.length) },
    { name: '返点收入', values: [data.wecom.wecom_rebate, data.live?.live_rebate].slice(0, channels.length) },
  ], ',.2f');
  plot.grid.right = 64;
  plot.yAxis.axisLabel = { interval: 0, lineHeight: 16,
    formatter: (name, index) => name + '\n' + integer.format(counts[index]) + ' 人' };
  plot.tooltip = { trigger: 'axis', confine: true, renderMode: 'richText',
    formatter: items => {
      const index = items[0].dataIndex;
      return channels[index] + ' · ' + integer.format(counts[index]) + ' 人' +
        items.map(item => '\n' + item.seriesName + ' ¥' + money.format(item.value)).join('');
    } };
  for (const series of plot.series) {
    series.barMaxWidth = 24;
    series.label.formatter = ({ value }) => compactNumber.format(value) + '元';
  }
  return plot;
}

function salesFlow(products) {
  const totals = new Map();
  for (const product of products) {
    const total = totals.get(product.product_type) ?? [0, 0];
    total[0] += product.wecom_gmv;
    total[1] += product.live_gmv ?? 0;
    totals.set(product.product_type, total);
  }
  const links = [...totals].flatMap(([target, values]) => values.map((value, index) => ({
    source: index ? '直播' : '企微', target, value,
  }))).filter(link => link.value > 0);
  if (!links.length) return null;
  const names = new Set(links.flatMap(({ source, target }) => [source, target]));
  return {
    tooltip: { trigger: 'item', confine: true, renderMode: 'richText', formatter: item =>
      (item.dataType === 'edge' ? item.data.source + ' → ' + item.data.target : item.name) +
      '\n成交金额 ¥' + money.format(item.value) },
    series: [{ type: 'sankey', left: 38, right: 105, top: 14, bottom: 14, nodeWidth: 16, nodeGap: 19,
      emphasis: { focus: 'adjacency' }, lineStyle: { color: 'source', opacity: .40, curveness: .5 },
      data: [...names].map((name, index) => ({ name, itemStyle: { color: palette[index % palette.length] } })), links }],
  };
}

function purchaseBox(rows) {
  if (!rows?.length) return null;
  const statistics = ['minimum', 'lower_quartile', 'median', 'upper_quartile', 'maximum'];
  const descriptions = ['最短', '下四分位', '中位数', '上四分位', '最长'];
  const days = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
  return {
    grid: { left: 12, right: 18, top: 32, bottom: 10, containLabel: true },
    xAxis: { type: 'category', data: rows.map(row => row.stage) },
    yAxis: { type: 'value', name: '加企微后天数', min: 0 },
    tooltip: { confine: true, renderMode: 'richText', formatter: ({ dataIndex }) => {
      const row = rows[dataIndex];
      return row.stage + ' · ' + integer.format(row.people) + ' 人' +
        statistics.map((key, index) => '\n' + descriptions[index] + ' ' + days.format(row[key]) + ' 天').join('');
    } },
    series: [{ type: 'boxplot', boxWidth: [24, 60],
      itemStyle: { borderWidth: 2 },
      data: rows.map(row => ({
        value: statistics.map(key => row[key]),
        itemStyle: row.stage === '复购'
          ? { color: '#a8e1d5', borderColor: teal }
          : { color: '#c8c2ff', borderColor: violet },
      })) }],
  };
}

function funnelOptions(summary, stages, { live = false } = {}) {
  if (!summary || !summary[stages[0][0]]) return null;
  const rows = stages.map(([key, name], index) => {
    const count = summary[key];
    const previous = index ? summary[stages[index - 1][0]] : null;
    const [start, end] = funnelGradients[index];
    return {
      name, value: 100 - index * (live ? 18 : 25), count,
      drop: previous == null ? null : previous - count,
      rate: previous ? percent.format(count / previous) : index ? '—' : '',
      itemStyle: { color: { type: 'linear', x: 0, y: 1, x2: 1, y2: 0,
        colorStops: [{ offset: 0, color: start }, { offset: 1, color: end }] } },
    };
  });
  return {
    tooltip: {
      formatter: ({ data }) => data.name + ' · ' + integer.format(data.count) + ' 人' +
        (data.drop == null ? '' : '<br>较上一步减少 ' + integer.format(data.drop) + ' 人' +
          (data.rate ? '<br>转化率 ' + data.rate : '')),
    },
    series: [{
      type: 'funnel', left: '4%', width: live ? '47%' : '55%', top: 10, bottom: 10, gap: 5,
      sort: 'none', min: 0, max: 100, minSize: '12%',
      label: { show: true, position: 'right', fontSize: 11, lineHeight: 15,
        formatter: ({ data }) => data.name + '\n' + integer.format(data.count) + ' 人' +
          (data.rate ? (live ? '  转化 ' : '  ') + data.rate : '') +
          (data.name === '留存企微' || (live && data.drop != null)
            ? '\n流失 ' + integer.format(data.drop) + ' 人' : '') },
      data: rows,
    }],
  };
}

function liveHeatmap(rows) {
  const cells = [];
  rows.forEach((row, y) => liveRates.forEach(([key], x) => {
    const value = row[key];
    if (value != null) cells.push({
      value: [x, y, value],
      label: { color: value >= .6 ? '#fff' : '#182436' },
    });
  }));
  if (!cells.length) return null;
  return {
    grid: { left: 8, right: 12, top: 32, bottom: 54, containLabel: true },
    xAxis: { type: 'category', position: 'top', data: ['到课', '完课', '交作业', '成交'],
      axisLabel: { interval: 0, fontSize: 11 } },
    yAxis: { type: 'category', inverse: true, data: rows.map(row => row.product),
      axisLabel: { interval: 0, width: 112, overflow: 'break', lineHeight: 14 } },
    visualMap: { min: 0, max: 1, orient: 'horizontal', left: 'center', bottom: 0,
      formatter: value => percent.format(value),
      inRange: { color: heatmapColors } },
    tooltip: { formatter: ({ value }) => liveRates[value[0]][1] + ' ' + percent.format(value[2]) },
    series: [{ type: 'heatmap', data: cells, label: { show: true, fontSize: 10,
      formatter: ({ value }) => percent.format(value[2]) } }],
  };
}

export function createValueReport(host, api, fields, teamInput, applyTeam, merchants = {}) {
  const page = node('div', undefined, 'value-report');
  const filters = node('form', undefined, 'ops-scoped-filters value-report-filters');
  const mode = select('mode', [['calendar', '经营日期'], ['cohort', '进粉日期']]);
  const start = node('input');
  start.type = 'date';
  start.name = 'start';
  const end = node('input');
  end.type = 'date';
  end.name = 'end';
  const days = node('input');
  days.type = 'number';
  days.name = 'days';
  days.min = '0';
  days.max = '36500';
  days.placeholder = '到今日';
  const duration = field('观察周期（天）', days);
  duration.hidden = true;
  days.disabled = true;
  mode.addEventListener('change', () => {
    duration.hidden = mode.value !== 'cohort';
    days.disabled = duration.hidden;
  });
  const grade = select('grade', [['', '全部年级']]);
  const merchant = select('merchant', [['', '全部已授权商家'], ...Object.entries(merchants)]);
  const lead = select('lead_product', [['', '全部引流商品']]);
  const product = select('product', [['', '全部在售商品']]);
  const submit = node('button', '应用筛选', 'primary action-button');
  filters.append(teamInput, field('日期口径', mode), field('开始日期', start), field('结束日期', end), duration);
  if (!fields || fields.includes('grade')) filters.append(field('年级', grade));
  if (Object.keys(merchants).length) {
    filters.append(field('商家', merchant));
    if (!fields || (fields.includes('lead_product') && fields.includes('merchant'))) {
      filters.append(field('引流商品', lead));
      const resetSources = () => {
        lead.value = '';
        lead.disabled = true;
        void refresh();
      };
      merchant.addEventListener('change', resetSources);
      teamInput.querySelector('select').addEventListener('change', resetSources);
    }
  }
  if (!fields || fields.includes('product')) filters.append(field('在售商品', product));
  filters.append(submit);
  const methodology = node('details', undefined, 'value-report-methodology');
  const list = node('ul');
  methodology.append(node('summary', '计算口径'), list);
  const status = node('p', undefined, 'access-status');
  status.setAttribute('role', 'status');
  const result = node('div', undefined, 'value-report-results');
  page.append(filters, methodology, status, result);
  host.replaceChildren(page);
  let version = 0;
  let disposed = false;
  let visualizations = [];

  function clearCharts() {
    visualizations.forEach(dispose => dispose());
    visualizations = [];
  }

  function replaceOptions(input, allLabel, options) {
    const value = input.value;
    input.replaceChildren(...select(input.name, [['', allLabel], ...options.map(item => [item, item])]).options);
    input.value = options.includes(value) ? value : '';
  }

  function render(data, current, bawan) {
    const graphs = [];
    function section(title, ...parts) {
      const block = node('section', undefined, 'value-report-section');
      if (title) block.append(node('h3', title));
      block.append(...parts);
      return block;
    }
    function graph(title, options, tall = false, control = null) {
      const tile = node('figure', undefined, 'value-report-figure');
      const canvas = node('div', undefined, tall ? 'value-report-plot value-report-plot-tall' : 'value-report-plot');
      tile.append(node('figcaption', title), canvas);
      if (control) {
        const selector = field('周期', control);
        const caption = tile.firstChild;
        const syncTitle = () => {
          const name = { day: '每日', week: '每周', month: '每月' }[control.value] + title;
          caption.firstChild.textContent = name;
          control.setAttribute('aria-label', name + '周期');
        };
        syncTitle();
        control.addEventListener('change', syncTitle);
        caption.append(selector);
      }
      if (options) graphs.push(() => drawPlot(canvas, options, control));
      else canvas.append(node('p', '所选范围内暂无记录。', 'access-status'));
      return tile;
    }
    function periodTrend(title, metric, headline) {
      // The portal and the reporting service roll out independently.
      if (!data.periods) return trend(title, 'months', 'value_month', [metric], {
        bars: metric === 'rebate_total', headline,
      });
      const names = { day: '按日', week: '按周', month: '按月' };
      const control = select(metric + '-period', Object.entries(names));
      control.value = data.automaticPeriod;
      const options = () => {
        const period = control.value;
        return trendOptions({ ...data, points: data.periods[period] }, 'points', 'income_period', [metric], {
          bars: metric === 'rebate_total', headline,
        });
      };
      return graph(title, data.periods.day.length ? options : null, false, control);
    }
    function trend(title, group, dimension, metrics, options) {
      return graph(title, trendOptions(data, group, dimension, metrics, options));
    }
    function row(...items) {
      const container = node('div', undefined, 'value-report-pair');
      container.append(...items);
      return container;
    }

    if (data.limited) {
      const charts = [];
      if (data.periods && Object.hasOwn(data.summary, 'value_per_fan')) {
        const value = data.summary.value_per_fan;
        charts.push(periodTrend('单粉产值', 'value_per_fan', '平均单粉产值 ' + (value == null ? '—' : money.format(value) + ' 元/人')));
      }
      if (data.periods && Object.hasOwn(data.summary, 'rebate_total')) {
        charts.push(periodTrend('返点收入趋势', 'rebate_total', '累计返点收入 ' + money.format(data.summary.rebate_total ?? 0) + ' 元'));
      }
      // Build a chart only from the permitted columns of its source tables.
      const tables = Object.fromEntries(data.tables.map(t => [t.id, t.rows]));
      const has = (id, keys) => tables[id]?.length && keys.every(k => Object.hasOwn(tables[id][0], k));
      const live = tables.live?.[0];
      const wecom = tables.wecom?.[0];
      if (has('summary', ['fans', 'first_buyers', 'repeat_buyers', 'first_rate']) &&
          has('wecom', ['deleted', 'opened', 'clicked', 'sent', 'link_buyers', 'delete_rate', 'open_rate', 'click_rate', 'wecom_rate'])) {
        charts.push(graph('企微用户与转化', wecomSummary({ summary: tables.summary[0], wecom }), true));
      }
      if (has('wecom', ['wecom_buyers', 'wecom_gmv', 'wecom_rebate']) &&
          (bawan || has('live', ['live_buyers', 'live_gmv', 'live_rebate']))) {
        charts.push(graph(bawan ? '企微成交金额与返点' : '企微与直播成交对比', channelComparison({ wecom, live }), true));
      }
      for (const [id, title, stages] of [
        ['wecomFunnel', '企微留存与购买漏斗', [['funnel_added', '新增 AI 企微'], ['funnel_retained', '留存企微'],
          ['funnel_clicked', '点击购买链接'], ['funnel_bought', '企微购买']]],
        ['liveFunnel', '直播转化漏斗', [['funnel_invited', '受邀'], ['funnel_attended', '到课'], ['funnel_completed', '完课'],
          ['funnel_homework', '提交作业'], ['funnel_purchased', '成交']]],
      ]) {
        if (has(id, stages.map(([key]) => key))) charts.push(graph(title, funnelOptions(tables[id][0], stages, { live: id === 'liveFunnel' }), true));
      }
      const rates = liveRates.map(([key]) => key);
      if (has('live', rates)) charts.push(graph('老师直播转化率', liveRateOptions(live), true));
      if (has('liveProducts', rates)) charts.push(graph('课程直播转化对比', liveHeatmap(tables.liveProducts), true));
      if (has('productsSold', bawan ? ['product_type', 'wecom_gmv'] : ['product_type', 'wecom_gmv', 'live_gmv'])) {
        charts.push(graph('成交金额流向 · 渠道到商品类型', salesFlow(tables.productsSold)));
      }
      for (const [key, title] of [['gmv', '商品成交额排行'], ['rebate_total', '商品返点收入排行']]) {
        if (!has('productsSold', [key])) continue;
        const ranked = [...tables.productsSold].sort((a, b) => b[key] - a[key]);
        charts.push(graph(title, barOptions(ranked.map(r => r.product), [
          { name: title, values: ranked.map(r => r[key]) },
        ], ',.2f', { longLabels: true }), true));
      }
      const life = ['retention', 'first_curve', 'repeat_curve'].filter(k => has('lifecycle', [k]));
      if (life.length) {
        const labels = Object.fromEntries(data.tables.find(t => t.id === 'lifecycle').columns.map(c => [c.id, [c.label, c.format]]));
        charts.push(graph('企微留存与累计购买率', trendOptions({ ...tables, labels }, 'lifecycle', 'age', life)));
      }
      if (has('purchaseDelays', ['minimum', 'lower_quartile', 'median', 'upper_quartile', 'maximum', 'people'])) {
        charts.push(graph('首购与复购耗时分布', purchaseBox(tables.purchaseDelays)));
      }
      renderLimited(data);
      const layout = [];
      while (charts.length) layout.push(charts.length === 1 ? charts.shift() : row(...charts.splice(0, 2)));
      result.prepend(...layout);
    } else {
      const products = [...data.productsSold].sort((a, b) => b.gmv - a.gmv);
      const rebates = [...products].sort((a, b) => b.rebate_total - a.rebate_total);
      const detailGroup = node('details', undefined, 'value-report-detail-group');
      detailGroup.append(node('summary', '查看数据明细'),
        section('企微对话成交明细', details({ ...data, wecom: [data.wecom] }, 'wecom', {})),
        ...(bawan ? [] : [section('课程直播转化明细', details(data, 'liveProducts', { teacher: '老师', product: '课程' }))]),
        section('商品售卖统计', details(data, 'productsSold', {
          product_type: '商品类型', product: '在售商品', teacher: '老师', product_grades: '适用年级',
        })),
        section('月度转化与单粉产值', details(data, 'months', { value_month: '月份' })),
        section('生命周期明细', details(data, 'lifecycle', { age: '加企微后天数' })));
      result.replaceChildren(
        section(null, row(
          periodTrend('单粉产值', 'value_per_fan', '平均单粉产值 ' + (data.summary.value_per_fan == null ? '—' :
            money.format(data.summary.value_per_fan) + ' 元/人')),
          periodTrend('返点收入趋势', 'rebate_total', '累计返点收入 ' + money.format(data.summary.rebate_total ?? 0) + ' 元'),
        )),
        section('成交概览', row(
          graph('企微用户与转化', wecomSummary(data), true),
          graph(bawan ? '企微成交金额与返点' : '企微与直播成交对比', channelComparison(data), true))),
        ...(data.sources ? [section('商家与引流商品转化产值',
          details(data, 'sources', { merchant: '商家', lead_product: '引流商品' }))] : []),
        section(bawan ? '企微转化' : '企微与直播转化', row(
          graph('企微留存与购买漏斗', funnelOptions(data.wecomFunnel, [
            ['funnel_added', '新增 AI 企微'], ['funnel_retained', '留存企微'],
            ['funnel_clicked', '点击购买链接'], ['funnel_bought', '企微购买'],
          ]), true),
          ...(bawan ? [] : [graph('直播转化漏斗', data.liveFunnel ? funnelOptions(data.liveFunnel, [
            ['funnel_invited', '受邀'], ['funnel_attended', '到课'], ['funnel_completed', '完课'],
            ['funnel_homework', '提交作业'], ['funnel_purchased', '成交'],
          ], { live: true }) : funnelOptions(data.live, [
            ['invited', '受邀'], ['attended', '到课'], ['live_buyers', '直播成交'],
          ], { live: true }), true)])), ...(bawan ? [] : [row(
          graph('老师直播转化率', liveRateOptions(data.live), true),
          graph('课程直播转化对比', liveHeatmap(data.liveProducts), true))])),
        section('商品表现', graph('成交金额流向 · 渠道到商品类型', salesFlow(products)), row(
          graph('商品成交额排行', barOptions(products.map(item => item.product), [
            { name: '企微', values: products.map(item => item.wecom_gmv) },
            ...(bawan ? [] : [{ name: '直播', values: products.map(item => item.live_gmv) }]),
          ], ',.2f', { stacked: true, longLabels: true }), true),
          graph('商品返点收入排行', barOptions(rebates.map(item => item.product), [
            { name: '返点收入', values: rebates.map(item => item.rebate_total) },
          ], ',.2f', { longLabels: true }), true))),
        section('用户生命周期', row(
          trend('企微留存与累计购买率', 'lifecycle', 'age', ['retention', 'first_curve', 'repeat_curve']),
          graph('首购与复购耗时分布', purchaseBox(data.purchaseDelays)))),
        detailGroup);
    }
    if (graphs.length) void renderEngine().then(() => {
      if (!disposed && current === version) visualizations = graphs.map(draw => draw());
    }).catch(() => {
      if (!disposed && current === version) {
        for (const plot of result.querySelectorAll('.value-report-plot')) {
          if (!plot.childElementCount) plot.textContent = '图表暂不可用，数值见下方明细。';
        }
      }
    });
  }

  function renderLimited(data) {
    const blocks = data.tables.map(({ id, label, columns, rows }) => {
      const labels = Object.fromEntries(columns.map(item => [item.id, [item.label, item.format]]));
      const table = details({ rows, columns: { rows: columns.map(item => item.id) }, labels }, 'rows', {});
      const block = node('details', undefined, 'value-report-section');
      block.open = data.tables.length === 1 || ['summary', 'sources', 'months'].includes(id);
      block.append(node('summary', label), table);
      return block;
    });
    result.replaceChildren(...(blocks.length ? blocks : [node('p', '所选范围内暂无可查看的数据。')]));
  }

  async function refresh() {
    const current = ++version;
    showLoading(status, '正在查询产值明细…');
    submit.disabled = true;
    try {
      const params = new URLSearchParams(new FormData(filters));
      const team = params.get('team');
      list.replaceChildren(...applyTeam(team).map(note => node('li', note)));
      const data = await (await api('/api/operations/production-value?' + params)).json();
      if (disposed || current !== version) return;
      if (data.grades) replaceOptions(grade, '全部年级', data.grades);
      if (data.leadProducts) {
        replaceOptions(lead, '全部引流商品', data.leadProducts);
        lead.disabled = false;
      }
      if (data.products) replaceOptions(product, '全部在售商品', data.products);
      [start.min, start.max] = data.coverage;
      [end.min, end.max] = data.coverage;
      status.textContent = '演示数据 · ' + data.coverage.join(' 至 ');
      clearCharts();
      render(data, current, team === 'bawan');
    } catch (error) {
      if (!disposed && current === version) status.textContent = error.message;
    } finally {
      if (!disposed && current === version) submit.disabled = false;
    }
  }
  filters.addEventListener('submit', event => {
    event.preventDefault();
    void refresh();
  });
  void refresh();
  return () => { disposed = true; clearCharts(); };
}
