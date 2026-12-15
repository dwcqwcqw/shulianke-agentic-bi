import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const script = readFileSync(new URL('../report-engine/engine/yunti-operations-date.js', import.meta.url), 'utf8');
function dateMask(cohort = 'true') {
  const window = {};
  const dataset = { fullRange: '2026-04-01 : 2026-11-26', cohort };
  runInNewContext(script, { window, document: { currentScript: { dataset } } });
  return choice => window.yuntiOverviewDateMask(JSON.stringify(choice)).extraFormData.filters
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
