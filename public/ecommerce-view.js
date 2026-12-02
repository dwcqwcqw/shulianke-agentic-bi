import { charts, defaultCharts, defaultFilters, months, observedMonths, resolveFilters, summarize, trafficTypes, visitors } from './ecommerce-data.js';

const blue = '#002fa7';
const ink = '#20242d';
const muted = '#5b6473';
const rule = '#e7eaf0';
const pale = '#dce6fb';
const number = new Intl.NumberFormat('zh-CN');
const pct = value => value == null ? '—' : (100 * value).toFixed(2) + '%';
const points = value => value == null ? '—' : (value > 0 ? '+' : '') + (100 * value).toFixed(2) + ' 个百分点';
const monthName = value => value + ' 月';
const trafficName = value => '流量 ' + value;
const tooltipStyle = { confine: true, renderMode: 'richText', backgroundColor: '#fff', borderColor: rule, textStyle: { color: ink, fontSize: 12 } };
const tooltipStats = item => '购买转化率  ' + pct(item.rate) +
  '\n购买会话  ' + number.format(item.purchases) +
  '\n全部会话  ' + number.format(item.sessions);
const category = data => ({ type: 'category', data, axisTick: { show: false }, axisLine: { lineStyle: { color: rule } }, axisLabel: { color: muted, fontSize: 11, interval: 0 } });
const rateAxis = () => ({ min: 0, type: 'value', splitNumber: 4, axisLabel: { color: muted, fontSize: 10, formatter: '{value}%' }, splitLine: { lineStyle: { color: rule } } });
const chartTitles = {
  trend: '月度购买转化率',
  waterfall: '购买转化率差异拆解',
  heatmap: '购买转化率 · 月份 × 访客',
  traffic: '主要流量组表现',
};
const chartHelp = {
  trend: '点月份联动 KPI 与流量排名。1 月与 4 月无样本。',
  waterfall: '比较所选两个月。组内变化与流量占比变化按两期平均权重拆解。',
  heatmap: '点色块查看该月与该类访客。灰色表示无样本。',
  traffic: '按会话数列前 8 组。点条形筛选该流量组。',
};

function trendOption(snapshot) {
  const { trend, filters } = snapshot;
  return {
    grid: { left: 40, right: 16, top: 18, bottom: 28 },
    xAxis: category(months.map(String)),
    yAxis: rateAxis(),
    tooltip: { ...tooltipStyle, trigger: 'axis', formatter: items => monthName(trend[items[0].dataIndex].month) + '\n' + tooltipStats(trend[items[0].dataIndex]) },
    series: [{
      type: 'line', id: 'conversion', color: blue, lineStyle: { width: 2 }, symbolSize: 6,
      connectNulls: false, areaStyle: { color: '#edf2fc' },
      data: trend.map(item => item.rate == null ? null : {
        value: item.rate * 100, symbolSize: filters.month === item.month ? 12 : 7,
        itemStyle: { color: blue, borderWidth: filters.month === item.month ? 3 : 0, borderColor: '#b8cdfc' },
      }),
    }],
  };
}

function waterfallOption(snapshot) {
  const { before, after, delta, within, mix, oneSided } = snapshot.comparison;
  const { baseline, target } = snapshot.filters;
  if (delta === null) return null;
  const steps = [
    { label: monthName(baseline), from: 0, to: before.rate, total: true },
    { label: '组内\n转化', from: before.rate, to: before.rate + within },
    { label: '流量\n占比', from: before.rate + within, to: before.rate + within + mix },
    { label: '单期\n组', from: before.rate + within + mix, to: before.rate + within + mix + oneSided },
    { label: monthName(target), from: 0, to: after.rate, total: true },
  ];
  return {
    grid: { left: 42, right: 16, top: 29, bottom: 44 },
    xAxis: category(steps.map(step => step.label)),
    yAxis: { ...rateAxis(), scale: true, min: Math.min(0, ...steps.map(step => Math.min(step.from, step.to) * 100)) },
    tooltip: { ...tooltipStyle, formatter: item => {
      const step = steps[item.dataIndex];
      return step.label.replace('\n', '') + '  ' + (step.total ? pct(step.to) + '\n' + tooltipStats(step.from === 0 && item.dataIndex === 0 ? before : after).split('\n').slice(1).join('\n') : points(step.to - step.from));
    } },
    series: [{
      type: 'custom', id: 'steps', data: steps.map((step, i) => [i, step.from * 100, step.to * 100]),
      encode: { x: 0, y: [1, 2] },
      renderItem(params, api) {
        const index = api.value(0);
        const step = steps[index];
        const start = api.coord([index, api.value(1)]);
        const end = api.coord([index, api.value(2)]);
        const width = api.size([1, 0])[0] * 0.55;
        const top = Math.min(start[1], end[1]);
        const label = step.total ? pct(step.to) : ((step.to >= step.from ? '+' : '') + ((step.to - step.from) * 100).toFixed(2));
        return {
          type: 'group', children: [
            { type: 'rect', shape: { x: start[0] - width / 2, y: top, width, height: Math.max(1, Math.abs(start[1] - end[1])), r: 2 },
              style: { fill: step.total ? blue : (step.to >= step.from ? '#7699ea' : '#bc6b45') } },
            { type: 'text', style: { x: start[0], y: top - 7, align: 'center', verticalAlign: 'bottom', text: label, font: '600 10px system-ui', fill: ink } },
          ],
        };
      },
    }],
  };
}

function heatmapOption(snapshot) {
  const keys = Object.keys(visitors);
  const { heatmap, filters } = snapshot;
  return {
    grid: { left: 69, right: 10, top: 10, bottom: 52 },
    xAxis: category(months.map(String)),
    yAxis: { ...category(keys.map(key => visitors[key])), inverse: true },
    visualMap: { min: 0, max: 40, dimension: 2, orient: 'horizontal', left: 'center', bottom: 2,
      itemHeight: 78, itemWidth: 9, text: ['≥40%', '0%'], textStyle: { color: muted, fontSize: 10 },
      inRange: { color: ['#edf3ff', '#94afea', blue] }, calculable: false },
    tooltip: { ...tooltipStyle, formatter: item => {
      const cell = heatmap[item.dataIndex];
      return monthName(cell.month) + ' · ' + visitors[cell.visitor] + '\n' + tooltipStats(cell) +
        (cell.sessions > 0 && cell.sessions < 30 ? '\n低样本（少于 30 次会话）' : '');
    } },
    series: [{
      type: 'heatmap', id: 'visitor-month',
      itemStyle: { borderColor: '#fff', borderWidth: 2, borderRadius: 3 },
      data: heatmap.map(cell => ({
        value: [cell.month - 1, keys.indexOf(cell.visitor), (cell.rate ?? 0) * 100],
        itemStyle: {
          ...(cell.rate == null ? { color: '#edf0f4' } : {}),
          ...(cell.month === filters.month && cell.visitor === filters.visitor ? { borderColor: '#0d1f4f', borderWidth: 2 } : {}),
        },
      })),
    }],
  };
}

function rankedTraffic(snapshot) {
  return [...snapshot.traffic].sort((a, b) => b.sessions - a.sessions || a.traffic - b.traffic).slice(0, 8);
}

function trafficOption(snapshot) {
  const traffic = rankedTraffic(snapshot);
  if (!traffic.length) return null;
  return {
    grid: { left: 56, right: 48, top: 8, bottom: 23 },
    xAxis: rateAxis(),
    yAxis: { ...category(traffic.map(item => trafficName(item.traffic))), inverse: true },
    tooltip: { ...tooltipStyle, formatter: item => trafficName(traffic[item.dataIndex].traffic) + '\n' + tooltipStats(traffic[item.dataIndex]) },
    series: [{
      type: 'bar', id: 'traffic', barMaxWidth: 14, showBackground: true,
      backgroundStyle: { color: '#f4f6fa' },
      label: { show: true, position: 'right', color: muted, fontSize: 10, formatter: item => pct(traffic[item.dataIndex].rate) },
      data: traffic.map(item => ({
        value: item.rate * 100,
        itemStyle: { color: snapshot.filters.traffic == null || snapshot.filters.traffic === item.traffic ? blue : pale, borderRadius: [0, 3, 3, 0] },
      })),
    }],
  };
}

const chartOptions = { trend: trendOption, waterfall: waterfallOption, heatmap: heatmapOption, traffic: trafficOption };
export const renderEngine = () => window.echarts ? Promise.resolve() : new Promise((resolve, reject) => {
  const script = document.createElement('script');
  script.src = '/vendor/echarts.min.js';
  script.onload = resolve;
  script.onerror = () => { script.remove(); reject(new Error('图表组件未能加载。')); };
  document.head.append(script);
});

export async function createEcommerceView(host, onChange) {
  const [rows] = await Promise.all([
    fetch('/api/ecommerce').then(response => {
      if (!response.ok) throw new Error('样例数据未能加载。');
      return response.json();
    }),
    renderEngine(),
  ]);
  const fields = [
    ['month', '月份', [[null, '全部月份'], ...months.map(month => [month, monthName(month)])]],
    ['traffic', '流量组', [[null, '全部流量组'], ...trafficTypes.map(group => [group, trafficName(group)])]],
    ['visitor', '访客', [[null, '全部访客'], ...Object.entries(visitors)]],
    ['weekend', '日期类型', [[null, '全部日期'], [false, '工作日'], [true, '周末']]],
  ];
  host.innerHTML = `
    <div class="ec-report">
      <header class="ec-title"><h2>电商购买转化</h2><p id="ec-scope"></p></header>
      <div class="ec-filters" id="ec-filters" aria-label="全局筛选"></div>
      <dl class="ec-kpis">
        <div><dt>会话数</dt><dd id="ec-sessions"></dd></div>
        <div><dt>购买会话</dt><dd id="ec-purchases"></dd></div>
        <div><dt>购买转化率</dt><dd id="ec-rate"></dd></div>
      </dl>
      <div id="ec-layout-status" class="sr-only" role="status"></div>
      <div id="ec-charts" class="ec-charts"></div>
      <details class="ec-notes">
        <summary>指标口径与数据限制</summary>
        <ul>
          <li>数据来自 online_shoppers_intention.csv，共 12,330 条会话。购买转化率 = Revenue 为真的会话数 ÷ 全部会话数。</li>
          <li>样例缺 1 月、4 月。流量组仅有编号。数据没有成交金额、投放费用和具体日期，描述性差异不能说明因果。</li>
          <li>点图或下拉切换筛选。月度趋势和访客热图保留切换所需的维度。流量排名保留全部流量组用于切换，展示前 8 组。对比拆解用指定的两个月，保留流量、访客和日期类型筛选。</li>
          <li>只在一个月出现的流量组没有两期组内转化率，其前后差异单独计入单期组贡献。</li>
        </ul>
      </details>
    </div>`;
  const get = id => host.querySelector('#ec-' + id);
  const controls = new Map();
  let view = { filters: defaultFilters, charts: defaultCharts };
  let snapshot;
  let layoutKey;
  const cards = new Map();
  const observer = new ResizeObserver(entries => entries.forEach(({ target }) => {
    if (target.clientWidth && target.clientHeight) cards.get(target.dataset.chart)?.instance?.resize();
  }));

  function applyPatch(patch) {
    const filters = resolveFilters(patch, view.filters);
    onChange(filters);
  }

  function addSelect(container, key, labelText, values) {
    const label = document.createElement('label');
    const select = document.createElement('select');
    select.id = 'ec-filter-' + key;
    select.replaceChildren(...values.map(([value, title]) => new Option(title, String(value))));
    label.append(labelText, select);
    select.addEventListener('change', () => {
      const value = values.find(([item]) => String(item) === select.value)[0];
      const opposite = { baseline: 'target', target: 'baseline' }[key];
      const patch = { [key]: value };
      if (opposite && view.filters[opposite] === value) patch[opposite] = view.filters[key];
      applyPatch(patch);
    });
    container.append(label);
    controls.set(key, select);
  }

  for (const [key, label, values] of fields) addSelect(get('filters'), key, label, values);
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'ec-reset';
  reset.textContent = '清除筛选';
  reset.addEventListener('click', () => applyPatch({ month: null, traffic: null, visitor: null, weekend: null }));
  get('filters').append(reset);

  function chooseFromChart(id, index) {
    const filters = view.filters;
    if (id === 'trend') {
      const { month } = snapshot.trend[index];
      return applyPatch({ month: filters.month === month ? null : month });
    }
    if (id === 'heatmap') {
      const { month, visitor } = snapshot.heatmap[index];
      if (filters.month === month && filters.visitor === visitor) return applyPatch({ month: null, visitor: null });
      return applyPatch({ month, visitor });
    }
    if (id === 'traffic') {
      const { traffic } = rankedTraffic(snapshot)[index];
      return applyPatch({ traffic: filters.traffic === traffic ? null : traffic });
    }
  }

  function createCard(id) {
    const card = document.createElement('section');
    const title = document.createElement('h3');
    const help = document.createElement('p');
    const plot = document.createElement('div');
    const empty = document.createElement('p');
    card.className = 'ec-chart ec-chart-' + id;
    title.textContent = chartTitles[id];
    help.className = 'ec-chart-help';
    help.textContent = chartHelp[id];
    plot.className = 'ec-plot';
    plot.dataset.chart = id;
    plot.setAttribute('aria-label', chartTitles[id]);
    empty.className = 'ec-empty';
    empty.textContent = id === 'waterfall' ? '当前范围至少有一个对比月没有样本。' : '当前范围没有样本。';
    card.append(title, help);
    if (id === 'waterfall') {
      const compare = document.createElement('div');
      compare.className = 'ec-compare';
      const choices = observedMonths.map(month => [month, monthName(month)]);
      addSelect(compare, 'baseline', '基准月', choices);
      addSelect(compare, 'target', '对比月', choices);
      const difference = document.createElement('strong');
      difference.id = 'ec-difference';
      compare.append(difference);
      card.append(compare);
    }
    card.append(plot, empty);
    observer.observe(plot);
    return { card, plot, empty, instance: null };
  }

  return {
    render(next) {
      view = next;
      snapshot = summarize(rows, view.filters);
      const { kpi, filters } = snapshot;
      const active = fields.flatMap(([key, , values]) => filters[key] === null ? [] : values.filter(([value]) => value === filters[key]).map(([, title]) => title));
      get('scope').textContent = active.length ? active.join(' · ') : '全部会话 · 电商访客样例';
      get('sessions').textContent = number.format(kpi.sessions);
      get('purchases').textContent = number.format(kpi.purchases);
      get('rate').textContent = pct(kpi.rate);
      reset.disabled = !active.length;

      const nextLayout = view.charts.join(',');
      if (layoutKey !== nextLayout) {
        for (const [id, card] of cards) {
          if (view.charts.includes(id)) continue;
          card.instance?.dispose();
          observer.unobserve(card.plot);
          cards.delete(id);
          if (id === 'waterfall') for (const key of ['baseline', 'target']) controls.delete(key);
        }
        for (const id of view.charts) if (!cards.has(id)) cards.set(id, createCard(id));
        get('charts').replaceChildren(...view.charts.map(id => cards.get(id).card));
        get('layout-status').textContent = view.charts.map(id => charts[id]).join('、');
        layoutKey = nextLayout;
      }
      for (const [key, select] of controls) select.value = String(filters[key]);
      if (get('difference')) get('difference').textContent = points(snapshot.comparison.delta);
      for (const [id, card] of cards) {
        const option = chartOptions[id](snapshot);
        card.empty.hidden = Boolean(option);
        card.plot.hidden = !option;
        if (!option) continue;
        if (!card.instance) {
          card.instance = window.echarts.init(card.plot);
          card.instance.on('click', 'series', item => chooseFromChart(id, item.dataIndex));
        }
        card.instance.setOption({
          textStyle: { fontFamily: 'system-ui, sans-serif' }, aria: { enabled: true },
          animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          animationDuration: 500, animationDurationUpdate: 380, ...option,
        });
        card.instance.resize();
      }
    },
  };
}
