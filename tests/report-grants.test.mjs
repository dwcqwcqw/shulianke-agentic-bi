import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { publicAccount, merchants } from '../access.mjs';
import { allFields, fieldCatalog, intersectFields, validateSelection, normalizeFields, allowedDimensions } from '../report-fields.mjs';

process.env.DATA_STUDIO_SUPERSET_MCP_JWT_SECRET = randomBytes(32).toString('hex');
const { productionValueReport, scopedMetrics } = await import('../report-gateway.mjs');
const user = fields => publicAccount({ role: 'internal', merchant_ids: [], field_grants: fields, section_ids: Object.keys(fieldCatalog) });

test('every metric appears in one permission group and all selections are valid', () => {
  for (const section of Object.values(fieldCatalog)) {
    assert.deepEqual(section.groups.flatMap(g => g.keys).sort(), Object.keys(section.metrics).sort());
  }
  assert.equal(validateSelection(normalizeFields(allFields())), undefined);
  assert.equal(normalizeFields({ payment: ['team_bawan', 'fans'] }, { payment: ['fans', 'team_shulianke'] }), null);
});

test('legacy account and key scopes do not grow with the catalog', () => {
  const legacy = user(null);
  assert.ok(!legacy.fields.channels.includes('channel_dau'));
  assert.ok(!legacy.fields.overview.includes('sale_gmv'));
  const old = user({ payment: ['fans'], channels: ['visits'] });
  assert.deepEqual(old.fields.payment, ['fans', 'team_shulianke', 'team_bawan']);
  assert.deepEqual(intersectFields(old.fields, { payment: ['fans'] }), { payment: ['fans', 'team_shulianke'] });
  assert.deepEqual(intersectFields({ payment: ['fans', 'team_bawan'] }, { payment: ['fans'] }), {});
  assert.deepEqual(intersectFields({ payment: ['fans', 'team_shulianke'] }, { payment: ['fans', 'team_bawan'] }), {});
});

test('all 14 detail-only metrics require the appropriate grouping', () => {
  const { dependencies } = fieldCatalog.payment;
  assert.equal(Object.keys(dependencies).length, 14);
  for (const [key, dim] of Object.entries(dependencies)) {
    assert.ok(validateSelection({ payment: [key, 'team_shulianke'] }));
    assert.equal(validateSelection({ payment: [key, 'team_shulianke', dim] }), undefined);
  }
  assert.ok(validateSelection({ payment: ['live_gmv', 'team_bawan'] }));
  assert.deepEqual(allowedDimensions('settlement', ['net_profit', 'month', 'sold_product']), { month: '月份' });
  assert.ok(validateSelection({ settlement: ['sales_received', 'entity'] }));
});

test('one trend exposes only selected values, with independent team restrictions', async t => {
  const account = user({ payment: ['team_shulianke', 'value_per_fan', 'value_period'] });
  const row = { income_period: '2026-10-01', value_per_fan: 2, rebate_total: 500 };
  const fixture = { summary: row, periods: { day: [row], week: [row], month: [row] },
    labels: { value_per_fan: ['单粉产值'], rebate_total: ['返点收入'] }, automaticPeriod: 'day' };
  t.mock.method(globalThis, 'fetch', async () => Response.json(fixture));
  await assert.rejects(productionValueReport(account, { team: 'bawan' }), { status: 403 });
  const report = await productionValueReport(account, {});
  assert.deepEqual(report.summary, { value_per_fan: 2 });
  assert.ok(!JSON.stringify(report).includes('rebate_total'));
  const weekly = await scopedMetrics(account, { section: 'payment', group: 'week' });
  assert.equal(weekly.rows[0].value_per_fan, 2);
  const existing = await productionValueReport(user({ payment: ['value_per_fan'] }), {});
  assert.ok(!existing.periods);
});

test('merchant scopes exclude platform series, incompatible dimensions cannot be queried', async t => {
  const account = user(allFields());
  account.rowGrants.channels = { [Object.keys(merchants)[0]]: ['*'] };
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { fields } = JSON.parse(options.body);
    assert.ok(!fields.includes('channel_dau'));
    return Response.json({ metrics: [{ id: 'visits' }, { id: 'channel_dau' }], rows: [],
      summary: { visits: 1, channel_dau: 9 }, merchants: [], rowScopeApplied: true });
  });
  assert.deepEqual((await scopedMetrics(account, { section: 'channels' })).summary, { visits: 1 });
  await assert.rejects(scopedMetrics(account, { section: 'channels', group: 'application' }), { status: 400 });
  await assert.rejects(scopedMetrics(account, { section: 'overview', team: 'bawan' }), { status: 400 });
  await assert.rejects(scopedMetrics(user({ settlement: ['sold_product', 'net_profit'] }),
    { section: 'settlement', group: 'sold_product' }), { status: 400 });
});

test('conversion metrics are granted independently of cash flow and existing grants', () => {
  const fields = user({ overview: ['cohort_first', 'cohort_day'] }).fields.overview;
  assert.deepEqual(fields, ['cohort_first', 'cohort_day']);
  for (const metric of ['cohort_repeat', 'cohort_deals']) {
    assert.deepEqual(allowedDimensions('overview', [metric, 'cohort_day']), { cohort_day: '进粉日期' });
  }
  assert.deepEqual(allowedDimensions('overview', ['cohort_paid', 'cohort_day']), {});
});

test('lead product filters, names and channel values respect payment grants', async t => {
  assert.ok(!user(null).fields.payment.includes('lead_product'));
  assert.ok(validateSelection({ payment: ['team_shulianke', 'fans', 'lead_product'] }));
  const limited = user({ payment: ['team_shulianke', 'merchant', 'fans'] });
  await assert.rejects(productionValueReport(limited, { lead_product: '引流书' }), { status: 403 });
  const row = { merchant: merchants.chenyue, lead_product: '引流书', fans: 10, wecom_rebate: 12, live_rebate: 5 };
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const body = JSON.parse(options.body);
    assert.deepEqual(body.merchants, ['chenyue']);
    assert.equal(body.lead_product, body.product ? '引流书' : '');
    return Response.json({ labels: {}, coverage: [], leadProducts: ['引流书'], sources: [row] });
  });
  const hidden = await productionValueReport(limited, { merchant: 'chenyue' });
  assert.ok(!JSON.stringify(hidden).includes('引流书'));
  const account = user({ payment: [...limited.fields.payment, 'lead_product', 'product', 'live_rebate'] });
  const result = await scopedMetrics(account, { section: 'payment', merchant: 'chenyue', lead_product: '引流书',
    product: '课程', table: 'sources' });
  assert.deepEqual(result.rows, [{ label: merchants.chenyue + ' · 引流书', merchant: merchants.chenyue,
    lead_product: '引流书', fans: 10, live_rebate: 5 }]);
});
