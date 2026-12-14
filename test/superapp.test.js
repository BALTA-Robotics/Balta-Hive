import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.BALTA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-test-'));
process.env.SUPERAPP_URL = 'https://app.example/api/v1/';
process.env.SUPERAPP_HIVE_KEY = 'secret';
const store = await import('../src/db.js');
const sa = await import('../src/superapp.js');

const res = (status, body = '') => ({ ok: status >= 200 && status < 300, status, text: async () => body });
beforeEach(() => store.db.exec('DELETE FROM superapp_outbox'));

test('parseQuantity reads a leading number and the unit', () => {
  assert.deepEqual(sa.parseQuantity('20 torba'), { quantity: 20, unit: 'torba' });
  assert.deepEqual(sa.parseQuantity('2,5 kg'), { quantity: 2.5, unit: 'kg' });
  assert.deepEqual(sa.parseQuantity('birkaç'), { quantity: null, unit: '' });
  assert.deepEqual(sa.parseQuantity(null), { quantity: null, unit: '' });
});

test('an analysis result becomes one suggestion per stock / to-buy / bought record, with no message text', () => {
  store.db.prepare("INSERT OR REPLACE INTO groups (jid, name, selected, allowed) VALUES ('g1', 'Atölye', 1, 1)").run();
  const n = sa.enqueueFromUpdate('g1', {
    stock_updates: [{ item: 'çimento', change: 'add', quantity: 5, unit: 'torba', note: 'secret chat text' }, { item: 'eldiven', change: 'out', quantity: null }, { item: 'x', change: 'bogus' }],
    to_buy: [{ item: 'vida', quantity: '20 adet', person: 'Ayşe', note: 'secret chat text' }],
    bought: [{ item: 'boya', quantity: null, person: 'Can' }],
  });
  assert.equal(n, 4);
  const rows = store.outboxPending().map((r) => JSON.parse(r.payload));
  assert.deepEqual(rows.map((r) => [r.kind, r.item_text, r.quantity]), [['ADD', 'çimento', 5], ['SET', 'eldiven', 0], ['TO_BUY', 'vida', 20], ['BOUGHT', 'boya', null]]);
  assert.equal(rows[2].group_label, 'Atölye');
  assert.equal(rows[2].sender_name, 'Ayşe');
  assert.ok(!JSON.stringify(rows).includes('secret chat text'));
});

test('flush sends with the key and a stable external_id, and marks them sent', async () => {
  sa.enqueueFromUpdate('g1', { stock_updates: [{ item: 'a', change: 'set', quantity: 1 }] });
  const calls = [];
  const out = await sa.flush(async (u, o) => { calls.push([u, o]); return res(201); });
  assert.deepEqual(out, { sent: 1, failed: 0 });
  assert.equal(calls[0][0], 'https://app.example/api/v1/inventory/hive/suggestions');
  assert.equal(calls[0][1].headers['X-HIVE-API-KEY'], 'secret');
  assert.match(JSON.parse(calls[0][1].body).external_id, /^hive-[0-9a-f]{8}-\d+$/);
  assert.equal(store.outboxPending().length, 0);
});

test('when the superapp is unreachable the suggestions wait and go out later, in order, once', async () => {
  sa.enqueueFromUpdate('g1', { stock_updates: [{ item: 'a', change: 'set', quantity: 1 }, { item: 'b', change: 'set', quantity: 2 }] });
  const down = await sa.flush(async () => { throw new Error('ECONNREFUSED'); });
  assert.deepEqual(down, { sent: 0, failed: 1 }); // stops at the first failure
  assert.equal(store.outboxPending().length, 2);
  const seen = [];
  await sa.flush(async (_u, o) => { seen.push(JSON.parse(o.body).item_text); return res(201); });
  assert.deepEqual(seen, ['a', 'b']);
  assert.equal(store.outboxPending().length, 0);
});

test('a 5xx or a wrong key keeps the suggestion for later; a 422 drops only that one', async () => {
  sa.enqueueFromUpdate('g1', { stock_updates: [{ item: 'a', change: 'set', quantity: 1 }] });
  await sa.flush(async () => res(503));
  await sa.flush(async () => res(401));
  assert.equal(store.outboxPending().length, 1);
  await sa.flush(async () => res(422, 'bad'));
  assert.equal(store.outboxPending().length, 0);
  assert.equal(store.outboxCounts().reddedildi, 1);
});

test('nothing is queued or sent when the superapp is not configured', async () => {
  const keep = process.env.SUPERAPP_HIVE_KEY;
  process.env.SUPERAPP_HIVE_KEY = '';
  assert.equal(sa.enqueueFromUpdate('g1', { stock_updates: [{ item: 'a', change: 'set', quantity: 1 }] }), 0);
  assert.deepEqual(await sa.flush(async () => assert.fail('must not call')), { sent: 0, failed: 0 });
  process.env.SUPERAPP_HIVE_KEY = keep;
});
