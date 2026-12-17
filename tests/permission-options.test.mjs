import assert from 'node:assert/strict';
import test from 'node:test';
import { allFields, fieldCatalog, liveKeys, valueTables, validateSelection } from '../report-fields.mjs';
import { permissionGroups } from '../public/permissions.js';

const options = (section, allowed) => permissionGroups(section, fieldCatalog[section], allowed);
const keys = groups => groups.flatMap(([, fields]) => fields.map(([key]) => key));

test('account permissions render each available grant once and respect MCP ceilings', () => {
  for (const [id, fields] of Object.entries(allFields())) {
    assert.deepEqual(keys(options(id)).sort(), fields.toSorted());
    const subset = fields.filter((_, index) => index % 2);
    assert.deepEqual(keys(options(id, subset)).sort(), subset.toSorted());
    assert.deepEqual(options(id, []), []);
  }
});

test('payment filters and conversion columns match the dashboard without extra grants', () => {
  const [teams, filters, sources, trend, months] = options('payment');
  assert.equal(teams[0], '授权团队');
  assert.deepEqual(filters[1].map(([, caption]) => caption), ['商家', '引流商品', '在售商品', '年级']);
  assert.equal(sources[0], valueTables.sources.label);
  assert.deepEqual(keys([sources]).sort(), [
    'fans', 'value_per_fan', 'rebate_total', 'buyers', 'gmv', 'wecom_buyers', 'wecom_gmv',
    'wecom_rebate', 'live_buyers', 'live_gmv', 'live_rebate',
  ].sort());
  assert.deepEqual(keys([trend]), ['value_period']);
  assert.ok(keys([months]).includes('value_month'));
  const selected = keys([filters, sources]);
  assert.equal(validateSelection({ payment: ['team_shulianke', ...selected] }), undefined);
  const bawan = selected.filter(key => !liveKeys.includes(key));
  assert.ok(!bawan.some(key => key.startsWith('live_')));
  assert.equal(validateSelection({ payment: ['team_bawan', ...bawan] }), undefined);
  assert.deepEqual(keys(options('payment', ['team_shulianke', 'value_per_fan', 'value_period'])),
    ['team_shulianke', 'value_per_fan', 'value_period']);
});
