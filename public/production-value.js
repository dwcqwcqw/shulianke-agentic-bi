import { renderEngine } from './ecommerce-view.js';
import { showLoading } from './watch-spinner.js';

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
  scroll.tabIndex = 0;
  scroll.append(table);
  return scroll;
}

function drawPlot(wrapper, options) {
  const chart = window.echarts.init(wrapper);
  chart.setOption({ color: ['#215bd3', '#0d8f81', '#7a61c7'], ...options });
  const resize = new ResizeObserver(() => {
    if (wrapper.clientWidth) chart.resize();
  });
  resize.observe(wrapper);
  return () => { resize.disconnect(); chart.dispose(); };
}

function trendOptions(data, group, dimension, metrics) {
  if (!data[group].length) return null;
  const format = data.labels[metrics[0]][1];
  return {
    grid: { left: 13, right: 18, top: metrics.length > 1 ? 40 : 22, bottom: 12, containLabel: true },
    legend: { show: metrics.length > 1, top: 0 },
    tooltip: { trigger: 'axis', valueFormatter: value => formatter(value, format) },
    xAxis: { type: 'category', data: data[group].map(row => String(row[dimension])) },
    yAxis: { type: 'value', axisLabel: { formatter: value => formatter(value, format) } },
    series: metrics.map(key => ({
      name: data.labels[key][0], type: 'line', symbolSize: 5, data: data[group].map(row => row[key]),
    })),
  };
}

const wecomRates = [
  ['delete_rate', '删除率'], ['open_rate', '开口率'], ['click_rate', '链接点击率'], ['wecom_rate', '购买率'],
];
const liveRates = [
  ['attendance_rate', '到课率'], ['completion_rate', '完课率'],
  ['homework_rate', '完课作业提交率'], ['live_rate', '成交转化率'],
];

function barOptions(categories, series, format, { stacked = false, longLabels = false } = {}) {
  if (!categories.length || series.every(item => item.values.every(value => value == null))) return null;
  const shortMoney = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
  return {
    grid: { left: 8, right: stacked ? 22 : 74, top: series.length > 1 ? 40 : 16, bottom: 8, containLabel: true },
    legend: { show: series.length > 1, top: 0 },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: value => formatter(value, format) },
    xAxis: { type: 'value', min: 0, ...(format === '.1%' ? { max: 1, interval: .25 } : {}),
      axisLabel: { formatter: value => format === ',.2f' ? shortMoney.format(value) : formatter(value, format) } },
    yAxis: { type: 'category', inverse: true, data: categories,
      axisLabel: { interval: 0, ...(longLabels ? { width: 115, overflow: 'break', lineHeight: 14 } : {}) } },
    series: series.map(({ name, values }) => ({
      name, type: 'bar', ...(stacked ? { stack: '渠道' } : {}), barMaxWidth: 19, data: values,
      label: { show: !stacked, position: 'right',
        formatter: item => item.value == null ? '' : format === ',.2f' ? shortMoney.format(item.value) : formatter(item.value, format) },
      itemStyle: stacked ? {} : { borderRadius: [0, 4, 4, 0] },
    })),
  };
}

function rateOptions(summary, rates) {
  return barOptions(rates.map(([, label]) => label),
    [{ name: '转化率', values: rates.map(([key]) => summary[key]) }], '.1%');
}

function funnelOptions(summary, stages, { live = false } = {}) {
  if (!summary || !summary[stages[0][0]]) return null;
  const shades = live ? [
    ['#983516', '#de633b'], ['#a64215', '#ec7b3a'], ['#a94f13', '#ef9146'],
    ['#a35e12', '#e7a34a'], ['#876014', '#e0b748'],
  ] : [['#4834d8', '#9575ff'], ['#1658d8', '#43aaff'],
    ['#087db4', '#40ccee'], ['#08766e', '#45ddc4']];
  const rows = stages.map(([key, name], index) => {
    const count = summary[key];
    const previous = index ? summary[stages[index - 1][0]] : null;
    const [start, end] = shades[index];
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
    if (row[key] != null) cells.push([x, y, row[key]]);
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
      inRange: { color: ['#eef5ff', '#a9c5f4', '#487cce', '#214f9a'] } },
    tooltip: { formatter: ({ value }) => liveRates[value[0]][1] + ' ' + percent.format(value[2]) },
    series: [{ type: 'heatmap', data: cells, label: { show: true, fontSize: 10,
      formatter: ({ value }) => percent.format(value[2]) } }],
  };
}

export function createValueReport(host, api, notes) {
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
  const product = select('product', [['', '全部商品']]);
  const submit = node('button', '应用筛选', 'primary action-button');
  filters.append(field('日期口径', mode), field('开始日期', start), field('结束日期', end),
    duration, field('年级', grade), field('商品', product), submit);
  const methodology = node('details', undefined, 'value-report-methodology');
  const list = node('ul');
  list.append(...notes.map(note => node('li', note)));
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
    input.value = value;
  }

  function render(data, current) {
    const graphs = [];
    function section(title, ...parts) {
      const block = node('section', undefined, 'value-report-section');
      if (title) block.append(node('h3', title));
      block.append(...parts);
      return block;
    }
    function graph(title, options, tall = false) {
      const tile = node('figure', undefined, 'value-report-figure');
      const canvas = node('div', undefined, tall ? 'value-report-plot value-report-plot-tall' : 'value-report-plot');
      tile.append(node('figcaption', title), canvas);
      if (options) graphs.push(() => drawPlot(canvas, options));
      else canvas.append(node('p', '所选范围内暂无记录。', 'access-status'));
      return tile;
    }
    function trend(title, group, dimension, metrics) {
      return graph(title, trendOptions(data, group, dimension, metrics));
    }
    function row(...items) {
      const container = node('div', undefined, items.length === 3 ? 'value-report-trio' : 'value-report-pair');
      container.append(...items);
      return container;
    }

    const people = ['fans', 'first_buyers', 'repeat_buyers'];
    const channels = ['企微', '直播'];
    const products = [...data.productsSold].sort((a, b) => b.gmv - a.gmv);
    const rebates = [...products].sort((a, b) => b.rebate_total - a.rebate_total);
    const detailGroup = node('details', undefined, 'value-report-detail-group');
    detailGroup.append(node('summary', '查看数据明细'),
      section('企微对话成交明细', details({ ...data, wecom: [data.wecom] }, 'wecom', {})),
      section('课程直播转化明细', details(data, 'liveProducts', { teacher: '老师', product: '课程' })),
      section('商品售卖统计', details(data, 'productsSold', {
        product_type: '商品类型', product: '商品', teacher: '老师', product_grades: '适用年级',
      })),
      section('月度转化与单粉产值', details(data, 'months', { value_month: '月份' })),
      section('生命周期明细', details(data, 'lifecycle', { age: '加企微后天数' })));
    result.replaceChildren(
      section('成交概览', row(
        graph('新增、首购与复购人数', barOptions(['新增 AI 企微', '首购人数', '复购人数'],
          [{ name: '人数', values: people.map(key => data.summary[key]) }], ',d')),
        graph('企微与直播成交额、返点', barOptions(channels, [
          { name: '成交金额', values: [data.wecom.wecom_gmv, data.live.live_gmv] },
          { name: '返点收入', values: [data.wecom.wecom_rebate, data.live.live_rebate] },
        ], ',.2f')),
        graph('各渠道成交人数', barOptions(channels, [
          { name: '人数', values: [data.wecom.wecom_buyers, data.live.live_buyers] },
        ], ',d')))),
      section('企微与直播转化', row(
        graph('企微留存与购买漏斗', funnelOptions(data.wecomFunnel, [
          ['funnel_added', '新增 AI 企微'], ['funnel_retained', '留存企微'],
          ['funnel_clicked', '点击购买链接'], ['funnel_bought', '企微购买'],
        ]), true),
        graph('直播转化漏斗', data.liveFunnel ? funnelOptions(data.liveFunnel, [
          ['funnel_invited', '受邀'], ['funnel_attended', '到课'], ['funnel_completed', '完课'],
          ['funnel_homework', '提交作业'], ['funnel_purchased', '成交'],
        ], { live: true }) : funnelOptions(data.live, [
          ['invited', '受邀'], ['attended', '到课'], ['live_buyers', '直播成交'],
        ], { live: true }), true)), row(
        graph('企微对话转化率', rateOptions(data.wecom, wecomRates)),
        graph('老师直播转化率', rateOptions(data.live, liveRates))),
        graph('课程直播转化对比', liveHeatmap(data.liveProducts), true)),
      section('商品表现', row(
        graph('商品成交额排行', barOptions(products.map(item => item.product), [
          { name: '企微', values: products.map(item => item.wecom_gmv) },
          { name: '直播', values: products.map(item => item.live_gmv) },
        ], ',.2f', { stacked: true, longLabels: true }), true),
        graph('商品返点收入排行', barOptions(rebates.map(item => item.product), [
          { name: '返点收入', values: rebates.map(item => item.rebate_total) },
        ], ',.2f', { longLabels: true }), true))),
      section('月度趋势', node('p', '当前范围单粉产值 ' + formatter(data.summary.value_per_fan, ',.2f') + ' 元/人',
        'value-report-spotlight'),
        row(trend('每月单粉产值', 'months', 'value_month', ['value_per_fan']),
          trend('每月首购转化率', 'months', 'value_month', ['first_rate'])),
        row(trend('每月成交额与返点', 'months', 'value_month', ['gmv', 'rebate_total']),
          trend('每月新增、首购与复购', 'months', 'value_month', people))),
      section('用户生命周期', row(trend('企微留存 · 加企微后天数', 'lifecycle', 'age', ['retention']),
        trend('首购与复购周期 · 加企微后天数', 'lifecycle', 'age', ['first_curve', 'repeat_curve']))),
      detailGroup);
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

  async function refresh() {
    const current = ++version;
    showLoading(status, '正在查询产值明细…');
    submit.disabled = true;
    try {
      const params = new URLSearchParams(new FormData(filters));
      const data = await (await api('/api/operations/production-value?' + params)).json();
      if (disposed || current !== version) return;
      replaceOptions(grade, '全部年级', data.grades);
      replaceOptions(product, '全部商品', data.products);
      [start.min, start.max] = data.coverage;
      [end.min, end.max] = data.coverage;
      status.textContent = '演示数据 · ' + data.coverage.join(' 至 ');
      clearCharts();
      render(data, current);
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
