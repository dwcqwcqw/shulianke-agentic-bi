import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const script = name => readFileSync(new URL('../report-engine/engine/' + name, import.meta.url), 'utf8');
function controls() {
  const window = {};
  const dataset = { fullRange: '2026-04-01 : 2026-11-26', cohort: 'true' };
  runInNewContext(script('yunti-operations-date.js'), { window, document: { currentScript: { dataset } }, queueMicrotask });
  return window;
}

test('both plots follow the applied range, with an exclusive Superset end', () => {
  const ui = controls();
  for (const [end, expected] of [['07-02', 'day'], ['07-03', 'week'], ['09-29', 'week'], ['09-30', 'month']]) {
    const range = '2026-06-01 : 2026-' + end;
    const mask = ui.yuntiOverviewDateMask(JSON.stringify({ range, mode: 'cohort', days: 7 }));
    assert.ok(!mask.extraFormData.filters.some(f => f.col === 'income_grain'));
    for (const plot of ['per_fan', 'income']) {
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
