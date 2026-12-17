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
  const select = ui.yuntiPeriodControl({ react, jsx, plot: 'per_fan' }).children[1];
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
