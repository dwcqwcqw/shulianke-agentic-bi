import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const script = readFileSync(new URL('../report-engine/engine/yunti-operations-date.js', import.meta.url), 'utf8');
function dateControls(cohort = 'true') {
  const window = {};
  const dataset = { fullRange: '2026-04-01 : 2026-11-26', cohort };
  runInNewContext(script, { window, document: { currentScript: { dataset } } });
  return window;
}

function dateMask(cohort) {
  const controls = dateControls(cohort);
  return choice => controls.yuntiOverviewDateMask(JSON.stringify(choice)).extraFormData.filters
    .find(item => item.col === 'income_grain')?.val[0];
}

test('income grain uses the selected inclusive days with an exclusive Superset end', () => {
  const grain = dateMask();
  assert.equal(grain({}), 'month');
  for (const [end, expected] of [['07-02', 'day'], ['07-03', 'week'], ['09-29', 'week'], ['09-30', 'month']]) {
    assert.equal(grain({ range: '2026-06-01 : 2026-' + end }), expected);
  }
});

test('manual selection survives cohort mode and leaves overview filters unchanged', () => {
  const grain = dateMask();
  for (const value of ['day', 'week', 'month']) {
    assert.equal(grain({ mode: 'cohort', days: 7, grain: value }), value);
  }
  assert.equal(grain({ grain: 'invalid' }), 'month');
  assert.equal(dateMask('')({ grain: 'week' }), undefined);
});

test('the auto option previews the date range even while a manual grain is active', () => {
  const controls = dateControls();
  const options = {};
  const jsx = (tag, props, key) => {
    if (tag === 'option') options[key] = props.children;
  };
  controls.yuntiOverviewDateControl({ jsx, control: { value: JSON.stringify({ grain: 'day' }) } });
  assert.equal(options.auto, '自动（按月）');
});
