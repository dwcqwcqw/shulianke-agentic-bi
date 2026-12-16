import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createUserData } from '../user-data.mjs';

const owner = randomUUID();
const source = () => ({ id: randomUUID(), revision: 1 });

test('bulk delete rejects empty, duplicate, demo and invalid file references before querying', async () => {
  const library = createUserData({ query: () => assert.fail('unexpected query') });
  const one = source();
  for (const items of [null, [], [one, one], [null], [{ ...one, id: 'demo-daily' }],
    [{ id: one.id }], [{ ...one, revision: 0 }], Array.from({ length: 13 }, source)]) {
    await assert.rejects(library.deleteSources(owner, items), { status: 400 });
  }
});

test('same-name files use distinct IDs and revisions in a single account-scoped request', async () => {
  const items = [source(), { ...source(), revision: 4 }];
  const calls = [];
  const library = createUserData({ query: async (_, params) => {
    calls.push(params);
    return { rowCount: 2 };
  } });
  const files = items.map(item => ({ ...item, name: '同名.csv' }));
  assert.deepEqual(await library.deleteSources(owner, files), { deleted: 2 });
  assert.deepEqual(calls, [[owner, JSON.stringify(items)]]);
});

test('a stale selection returns a conflict for the entire batch', async () => {
  const library = createUserData({ query: async () => ({ rowCount: 0 }) });
  await assert.rejects(library.deleteSources(owner, [source(), source()]), { status: 409 });
});
