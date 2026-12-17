import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const script = name => readFileSync(new URL('../report-engine/engine/' + name, import.meta.url), 'utf8');
function controls({ location = new URL('https://example.test/superset/dashboard/yunti-ops-payment/'), parent, history } = {}) {
  const window = { location, parent };
  const dataset = { fullRange: '2026-04-01 : 2026-11-26', cohort: 'true' };
  runInNewContext(script('yunti-operations-date.js'), {
    window, location, history, URL, URLSearchParams, document: { currentScript: { dataset } }, queueMicrotask,
  });
  return window;
}

test('team changes remain drafts, including switching back before Apply', () => {
  const messages = [];
  const ui = controls({ parent: { postMessage: msg => messages.push(msg) } });
  const id = 'NATIVE_FILTER-ops-team';
  const draft = {};
  const select = () => ui.yuntiTeamControl({ jsx: (_, props) => props, control: {
    value: draft[id]?.filterState.value, onChange: value => { draft[id] = ui.yuntiTeamMask(value); },
  } });
  assert.equal(select().value, 'shulianke');
  select().onChange({ currentTarget: { value: 'bawan' } });
  assert.equal(select().value, 'bawan');
  assert.equal(messages.length, 0);
  select().onChange({ currentTarget: { value: 'shulianke' } });
  assert.equal(Object.keys(draft[id].extraFormData).length, 0);
  assert.equal(ui.yuntiApplyTeam(draft), false);
  assert.equal(messages.length, 0);
});

test('Apply carries date and grade together without route markers or undefined flags', () => {
  const messages = [];
  const ui = controls({ parent: { postMessage: msg => messages.push(msg) } });
  const date = 'NATIVE_FILTER-ops-value_date';
  const grade = 'NATIVE_FILTER-ops-grade';
  const draft = {
    'NATIVE_FILTER-ops-team': ui.yuntiTeamMask('bawan'),
    [date]: ui.yuntiOverviewDateMask(JSON.stringify({ range: '2026-11-19 : 2026-11-26' })),
    [grade]: { filterState: { value: ['初一'], validateStatus: undefined },
      extraFormData: { filters: [{ col: 'grade', op: 'IN', val: ['初一'] }] } },
  };
  const codec = { encode: obj => {
    assert.ok(!('validateStatus' in obj[grade].filterState));
    return JSON.stringify(obj);
  } };
  assert.equal(ui.yuntiApplyTeam(draft, { [date]: {}, [grade]: {} }, codec), true);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].team, 'bawan');
  const location = new URL('https://example.test/superset/dashboard/yunti-ops-bawanpayment/?standalone=2' + messages[0].fragment);
  let destination;
  const next = controls({ location, history: { replaceState: (_, title, url) => { destination = url; } } });
  const applied = JSON.parse(destination.searchParams.get('native_filters'));
  assert.deepEqual(Object.keys(applied), [date, grade]);
  assert.deepEqual(applied[grade].filterState.value, ['初一']);
  assert.equal(applied[date].extraFormData.time_range, '2026-11-19 : 2026-11-26');
  assert.equal(next.yuntiTeamMask('shulianke').extraFormData.operations_team, 'shulianke');
});

test('income and traffic plots follow the applied range, with an exclusive Superset end', () => {
  const ui = controls();
  for (const [end, expected] of [['07-02', 'day'], ['07-03', 'week'], ['09-29', 'week'], ['09-30', 'month']]) {
    const range = '2026-06-01 : 2026-' + end;
    const mask = ui.yuntiOverviewDateMask(JSON.stringify({ range, mode: 'cohort', days: 7 }));
    assert.ok(!mask.extraFormData.filters.some(f => f.col === 'income_grain'));
    for (const plot of ['per_fan', 'income', 'traffic']) {
      const actual = ui.yuntiBindPeriod(plot, { extra_form_data: mask.extraFormData }, {}, period => period);
      assert.equal(actual, expected);
    }
  }
});

test('changing a period redraws only that chart and resets on new dates', () => {
  const ui = controls();
  const drawn = [];
  const render = (plot, form = {}) => ui.yuntiBindPeriod(plot, form, {
    echartRef: { current: { getEchartInstance: () => ({ setOption: period => drawn.push([plot, period]) }) } },
  }, period => period);
  render('per_fan');
  render('income');
  const jsx = (tag, props) => ({ tag, ...props });
  const react = { useReducer: () => [0, () => {}], useEffect: () => {} };
  const select = ui.yuntiPeriodControl({ react, jsx, plot: 'per_fan' }).children.at(-1);
  assert.deepEqual(Array.from(select.children, option => option.children), ['按日', '按周', '按月']);
  assert.equal(select.value, 'month');
  select.onChange({ currentTarget: { value: 'week' } });
  assert.deepEqual(drawn, [['per_fan', 'week']]);
  assert.equal(render('per_fan'), 'week');
  assert.equal(render('income'), 'month');
  assert.equal(render('per_fan', { time_range: '2026-10-01 : 2026-10-08' }), 'day');
});

test('weeks start Monday, combining rebates and fan counts before division', () => {
  const context = {};
  runInNewContext(script('yunti-production-value.js'), context);
  const rows = [
    { income_period: '2026-11-23', fans: 3, rebate_total: 60 },
    { income_period: '2026-11-22', fans: 0, rebate_total: 15 },
    { income_period: '2026-11-24', fans: 1, rebate_total: 100 },
  ];
  const buckets = context.yuntiValueBuckets(rows, 'week');
  assert.equal(buckets.length, 2);
  assert.equal(buckets[0].period, '2026-11-16 周');
  assert.equal(buckets[1].rebate / buckets[1].fans, 40);
  assert.equal(context.yuntiValueBuckets(rows, 'month')[0].rebate, 175);
});

test('daily active users average only reported days in each partial week and month', () => {
  const ui = controls();
  const ctx = { yuntiBindPeriod: ui.yuntiBindPeriod };
  runInNewContext(script('yunti-production-value.js'), ctx);
  const rows = [
    { traffic_day: '2026-11-03', dau: 0 },
    { traffic_day: '2026-11-02', dau: 200 },
    { traffic_day: '2026-11-04', dau: null },
    { traffic_day: '2026-11-01', dau: 300 },
    { traffic_day: '2026-10-31', dau: 500 },
  ];
  const draw = time_range => ctx.yuntiProductionValue({}, rows, { operations_value_plot: 'traffic', time_range }, 650, {});
  const values = chart => Array.from(chart.series[0].data);
  const weekly = draw('2026-10-01 : 2026-11-26');
  assert.deepEqual(values(weekly), [400, 100]);
  assert.deepEqual(Array.from(weekly.xAxis.data), ['2026-10-31', '2026-11-02']);
  assert.match(weekly.tooltip.formatter([{ dataIndex: 0, value: 400 }]), /2026-10-31 至 2026-11-01/);
  assert.deepEqual(values(draw('2026-10-31 : 2026-11-05')), [500, 300, 200, 0]);
  assert.deepEqual(values(draw('2026-01-01 : 2026-11-05')), [500, 167]);
});

test('period titles track automatic dates, manual choices, and date resets across dashboards', () => {
  const ui = controls();
  const react = { useReducer: () => [0, () => {}], useLayoutEffect: () => {} };
  const cases = {
    journey: ['企微进入智能私域率 · 场景 × 日', '企微进入智能私域率 · 场景 × 周', '企微进入智能私域率 · 场景 × 月'],
    traffic: ['全平台每日活跃人数趋势', '全平台周均活跃人数趋势', '全平台月均活跃人数趋势'],
    channel_rank: ['渠道日活跃人数排行', '渠道周均活跃人数排行', '渠道月均活跃人数排行'],
    sales: ['每日销售收入与退款', '每周销售收入与退款', '每月销售收入与退款'],
    income: ['每日返点收入趋势', '每周返点收入趋势', '每月返点收入趋势'],
    per_fan: ['每日单粉产值', '每周单粉产值', '每月单粉产值'],
    cohort: ['按日转化明细', '按周转化明细', '按月转化明细'],
  };
  for (const [plot, [day, week, month]] of Object.entries(cases)) {
    const form = plot === 'cohort' ? { operations_cohort_matrix: true } : { operations_value_plot: plot };
    const title = () => ui.yuntiUsePeriodTitle(react, form, '默认');
    const apply = time_range => {
      form.extra_form_data = { time_range };
      if (plot === 'cohort') ui.yuntiCohortPeriod(form);
      else ui.yuntiBindPeriod(plot, form, {}, v => v);
    };
    apply('2026-03-01 : 2026-04-01');
    assert.equal(title(), day);
    if (plot === 'cohort') ui.yuntiCohortPeriod(form).value = 'month';
    else ui.yuntiPeriodControl({ react, jsx: (_, props) => props, plot }).children.at(-1)
      .onChange({ currentTarget: { value: 'month' } });
    apply('2026-03-01T00:00:00 : 2026-04-01T00:00:00');
    assert.equal(title(), month);
    apply('2026-03-01 : 2026-04-02');
    assert.equal(title(), week);
    apply('2026-03-01 : 2026-06-30');
    assert.equal(title(), month);
  }
  assert.equal(ui.yuntiUsePeriodTitle(react, {}, '分布'), '分布');
});

test('sales aggregate daily receipts and refunds in cents across a Monday and month boundary', () => {
  const ui = controls();
  const ctx = { yuntiBindPeriod: ui.yuntiBindPeriod };
  runInNewContext(script('yunti-production-value.js'), ctx);
  const rows = [
    { finance_day: '2026-11-02', sales_received: 20.10, sales_refund: 1.05 },
    { finance_day: '2026-10-31', sales_received: 12.12, sales_refund: 0.11 },
    { finance_day: '2026-11-01', sales_received: 10.11, sales_refund: 0.12 },
  ];
  const draw = time_range => ctx.yuntiProductionValue({}, rows, { operations_value_plot: 'sales', time_range }, 800, {});
  const data = chart => Array.from(chart.series, s => Array.from(s.data));
  assert.deepEqual(data(draw('2026-10-31 : 2026-11-03'))[1], [12.01, 9.99, 19.05]);
  const weekly = draw('2026-10-01 : 2026-11-03');
  assert.deepEqual(data(weekly), [[22.23, 20.1], [22, 19.05], [0.23, 1.05]]);
  assert.deepEqual(Array.from(weekly.legend.selector, item => item.title), ['全选', '反选']);
  assert.deepEqual(data(draw('2026-01-01 : 2026-11-03'))[1], [12.01, 29.04]);
  const trend = ctx.yuntiProductionValue({}, [{ traffic_day: '2026-10-31', dau: 10 }],
    { operations_value_plot: 'traffic', time_range: '2026-01-01 : 2026-11-03' }, 800, {});
  assert.equal(trend.yAxis.name, undefined);
  assert.equal(trend.series[0].name, '月均活跃人数');
});

test('channel ranking has one period control and always covers all dates applied at the top', () => {
  const ui = controls();
  const ctx = { yuntiBindPeriod: ui.yuntiBindPeriod };
  runInNewContext(script('yunti-production-value.js'), ctx);
  const rows = [
    { traffic_day: '2026-10-31', A: 0, B: 600 },
    { traffic_day: '2026-11-01', A: 200, B: null },
    { traffic_day: '2026-11-02', A: 100, B: 50 },
    { traffic_day: '2026-11-03', A: 120, B: 100 },
  ];
  const form = { operations_value_plot: 'channel_rank', time_range: '2026-10-01 : 2026-11-26' };
  let chart;
  const refs = { echartRef: { current: { getEchartInstance: () => ({ setOption: option => { chart = option; } }) } } };
  const draw = () => ctx.yuntiProductionValue({}, rows, form, 720, refs);
  const getControl = () => ui.yuntiPeriodControl({ react: { useReducer: () => [0, () => {}] },
    jsx: (_, props) => props, plot: 'channel_rank' }).children;
  chart = draw();
  assert.equal(getControl().length, 2);
  assert.equal(getControl()[0].children, '周期');
  assert.equal(getControl()[1].value, 'week');
  assert.deepEqual(Array.from(chart.yAxis.data), ['B', 'A']);
  assert.deepEqual(Array.from(chart.series[0].data), [250, 105]);
  const tooltip = () => chart.tooltip.formatter([{ dataIndex: 0 }]);
  assert.match(tooltip(), /2026-10-31 至 2026-11-03/);
  assert.match(tooltip(), /11-02 至 11-03  75 人/);
  getControl()[1].onChange({ currentTarget: { value: 'month' } });
  assert.deepEqual(Array.from(chart.series[0].data), [250, 105]);
  assert.match(tooltip(), /2026-10  600 人/);
  assert.match(tooltip(), /2026-11  75 人/);
  form.time_range = '2026-11-02 : 2026-11-04';
  chart = ctx.yuntiProductionValue({}, rows.slice(2), form, 720, refs);
  assert.equal(getControl()[1].value, 'day');
  assert.deepEqual(Array.from(chart.series[0].data), [110, 75]);
  assert.match(tooltip(), /2026-11-02  100 人/);
});

test('journey heatmap weights conversions by scene and bucket, clips partial weeks, and hides crowded labels', () => {
  const ui = controls();
  const ctx = { yuntiBindPeriod: ui.yuntiBindPeriod };
  runInNewContext(script('yunti-production-value.js'), ctx);
  const form = { operations_value_plot: 'journey', time_range: '2026-10-01 : 2026-11-26' };
  const row = (journey_day, added, linked_entries, scene = '图书扫码') => ({journey_day, scene, added, linked_entries});
  const rows = [row('2026-11-02', 10, 0), row('2026-10-31', 10, 5), row('2026-11-01', 90, 9),
    row('2026-11-01', 5, 2, '客服咨询'), row('2026-11-02', 0, 0, '客服咨询')];
  let chart;
  const refs = { echartRef: { current: { getEchartInstance: () => ({ setOption: option => { chart = option; } }) } } };
  const series = () => chart.series[0];
  const value = (scene, x) => series().data.find(d => d[0] === x && d[1] === chart.yAxis.data.indexOf(scene));
  chart = ctx.yuntiJourneyHeatmap(rows, form, 760, refs);
  assert.equal(series().label.show, true);
  assert.equal(value('图书扫码', 0)[2], .14);
  assert.equal(value('客服咨询', 0)[2], .4);
  assert.equal(value('图书扫码', 1)[2], 0);
  assert.equal(value('客服咨询', 1), undefined);
  const tip = chart.tooltip.formatter({value: value('图书扫码', 0)});
  assert.match(tip, /2026-10-31 至 2026-11-01/);
  assert.match(tip, /14.0%.*14 人.*100 人/s);
  const change = period => ui.yuntiPeriodControl({react: {useReducer: () => [0, () => {}]},
    jsx: (_, props) => props, plot: 'journey'}).children[1].onChange({currentTarget: {value: period}});
  change('month');
  assert.deepEqual([...chart.xAxis.data], ['2026-10', '2026-11']);
  assert.equal(value('图书扫码', 1)[2], .09);
  change('day');
  assert.equal(chart.xAxis.data.length, 3);
  const history = Array.from({length: 694}, (_, i) => row(new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0,10), 4, 1));
  form.time_range = '2025-01-01 : 2026-11-26';
  chart = ctx.yuntiJourneyHeatmap(history, form, 780, refs);
  assert.equal(chart.xAxis.data.length, 23);
  assert.equal(series().label.show, false);
  change('week');
  assert.equal(chart.xAxis.data.length, 100);
  assert.equal(series().label.show, false);
  change('day');
  assert.equal(chart.xAxis.data.length, 694);
  assert.equal(chart.dataZoom[0].show, true);
});
