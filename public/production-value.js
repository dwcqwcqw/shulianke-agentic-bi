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

function cards(data, group, keys = data.columns[group]) {
  const grid = node('div', undefined, 'ops-metric-cards');
  for (const key of keys) {
    const [label, format] = data.labels[key];
    const card = node('div');
    card.append(node('span', label), node('strong', formatter(data[group][key], format)));
    grid.append(card);
  }
  return grid;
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

function drawTrend(wrapper, data, group, dimension, metrics) {
  const chart = window.echarts.init(wrapper);
  const format = data.labels[metrics[0]][1];
  chart.setOption({
    color: ['#215bd3', '#0d8f81'],
    grid: { left: 13, right: 18, top: metrics.length > 1 ? 40 : 22, bottom: 12, containLabel: true },
    legend: { show: metrics.length > 1, top: 0 },
    tooltip: { trigger: 'axis', valueFormatter: value => formatter(value, format) },
    xAxis: { type: 'category', data: data[group].map(row => String(row[dimension])) },
    yAxis: { type: 'value', axisLabel: { formatter: value => formatter(value, format) } },
    series: metrics.map(key => ({
      name: data.labels[key][0], type: 'line', symbolSize: 5, data: data[group].map(row => row[key]),
    })),
  });
  const resize = new ResizeObserver(() => {
    if (wrapper.clientWidth) chart.resize();
  });
  resize.observe(wrapper);
  return () => { resize.disconnect(); chart.dispose(); };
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
    function graph(title, group, dimension, metrics) {
      const tile = node('figure', undefined, 'value-report-figure');
      const canvas = node('div', undefined, 'value-report-plot');
      tile.append(node('figcaption', title), canvas);
      if (data[group].length) graphs.push(() => drawTrend(canvas, data, group, dimension, metrics));
      else canvas.append(node('p', '所选范围内暂无记录。', 'access-status'));
      return tile;
    }
    function pair(...items) {
      const container = node('div', undefined, 'value-report-pair');
      container.append(...items);
      return container;
    }

    result.replaceChildren(
      section('', cards(data, 'summary')),
      section('企微对话成交', cards(data, 'wecom', ['delete_rate', 'open_rate', 'click_rate', 'wecom_rate', 'wecom_gmv', 'wecom_rebate']),
        details({ ...data, wecom: [data.wecom] }, 'wecom', {})),
      section('老师直播成交', cards(data, 'live', ['attendance_rate', 'completion_rate', 'homework_rate', 'live_rate', 'live_gmv', 'live_rebate']),
        details(data, 'liveProducts', { teacher: '老师', product: '课程' })),
      section('商品售卖统计', details(data, 'productsSold', {
        product_type: '商品类型', product: '商品', teacher: '老师', product_grades: '适用年级',
      })),
      section('月度趋势', pair(graph('每月单粉产值', 'months', 'value_month', ['value_per_fan']),
        graph('每月首购转化率', 'months', 'value_month', ['first_rate'])),
        details(data, 'months', { value_month: '月份' })),
      section('用户生命周期', pair(graph('企微留存 · 加企微后天数', 'lifecycle', 'age', ['retention']),
        graph('首购与复购周期 · 加企微后天数', 'lifecycle', 'age', ['first_curve', 'repeat_curve'])),
        details(data, 'lifecycle', { age: '加企微后天数' })),
    );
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
