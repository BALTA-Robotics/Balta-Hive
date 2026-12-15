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
  const rows = store.outboxPending().map((r) => JSON.parse(r.payload).body);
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

test('the daily summary is built from today\'s records without message text, and is queued once a day after the set hour', async () => {
  store.db.exec('DELETE FROM emergencies; DELETE FROM superapp_items; DELETE FROM superapp_purchases');
  store.db.prepare("INSERT OR REPLACE INTO groups (jid, name, selected, allowed) VALUES ('g1', 'Atölye', 1, 1)").run();
  store.addEmergency('g1', { title: 'Su kaçağı', detail: 'Ayşe: SECRET detail text', severity: 'kritik' });
  // stock and the buy lists now come from the superapp copy (Hive keeps none of its own)
  store.replaceSuperappPurchases([{ id: 1, item: 'vida', amount: '20 adet', status: 'CLOSED', requested_by: 'Can', group_label: '', created_at: new Date().toISOString(), closed_at: new Date().toISOString() }]);
  store.replaceSuperappItems([{ id: 1, sku: 'E-1', name: 'eldiven', quantity: 0, threshold: 5 }]);
  const s = sa.buildDailySummary('2026-12-14');
  assert.equal(s.date, '2026-12-14');
  assert.deepEqual(s.new_emergencies, [{ title: 'Su kaçağı', severity: 'kritik' }]);
  assert.deepEqual(s.bought, [{ item: 'vida', quantity: '20 adet' }]);
  assert.deepEqual(s.low_stock.map((x) => x.item), ['eldiven']);
  assert.ok(!JSON.stringify(s).includes('SECRET'));

  store.db.exec("DELETE FROM settings WHERE key = 'superapp_daily_last'");
  process.env.SUPERAPP_DAILY_HOUR = '21';
  const before = new Date('2026-12-14T17:00:00Z'); // 20:00 in Istanbul
  const after = new Date('2026-12-14T18:30:00Z'); // 21:30 in Istanbul
  assert.equal(sa.maybeEnqueueDaily(before), false);
  assert.equal(sa.maybeEnqueueDaily(after), true);
  assert.equal(sa.maybeEnqueueDaily(after), false); // once per day
  const sent = [];
  await sa.flush(async (u, o) => { sent.push([u, JSON.parse(o.body)]); return res(201); });
  assert.equal(sent[0][0], 'https://app.example/api/v1/inventory/hive/daily-summary');
  assert.equal(sent[0][1].date, '2026-12-14');
  assert.equal(sent[0][1].external_id, undefined);
});

test('critical and high emergencies are pushed at once (and their closing), medium ones and message text never', async () => {
  store.db.exec('DELETE FROM emergencies');
  store.db.prepare("INSERT OR REPLACE INTO groups (jid, name, selected, allowed) VALUES ('g1', 'Atölye', 1, 1)").run();
  const hi = Number(store.addEmergency('g1', { title: 'Yangın çıktı', detail: 'Ayşe: SECRET detail', severity: 'kritik' }));
  const mid = Number(store.addEmergency('g1', { title: 'Musluk damlıyor', detail: 'x', severity: 'orta' }));
  assert.equal(sa.enqueueEmergency('g1', { id: hi, title: 'Yangın çıktı', severity: 'kritik', status: 'acik' }), true);
  assert.equal(sa.enqueueEmergency('g1', { id: mid, title: 'Musluk damlıyor', severity: 'orta', status: 'acik' }), false);
  sa.resolveEmergency(hi, 'söndü'); // closing (from the analysis, the panel or an admin command) is pushed too
  sa.resolveEmergency(mid, 'tamir edildi'); // a medium one is closed locally and nothing is pushed
  const sent = [];
  await sa.flush(async (u, o) => { sent.push([u, JSON.parse(o.body)]); return res(201); });
  assert.equal(sent.length, 2);
  assert.ok(sent.every(([u]) => u === 'https://app.example/api/v1/inventory/hive/emergencies'));
  assert.deepEqual(sent.map(([, b]) => [b.status, b.title, b.severity, b.group_label]), [['acik', 'Yangın çıktı', 'kritik', 'Atölye'], ['cozuldu', 'Yangın çıktı', 'kritik', 'Atölye']]);
  assert.equal(sent[0][1].external_id, sent[1][1].external_id); // the closing updates the same record
  assert.ok(!JSON.stringify(sent).includes('SECRET'));
});

test('pullItems stores the superapp inventory, and a failed pull keeps the old copy', async () => {
  process.env.SUPERAPP_URL = 'https://app.example/api/v1'; process.env.SUPERAPP_HIVE_KEY = 'k';
  const sa = await import('../src/superapp.js');
  const store = await import('../src/db.js');
  let seen;
  const ok = async (u, o) => { seen = { u, key: o.headers['X-HIVE-API-KEY'] }; return { ok: true, json: async () => ({ success: true, data: [{ id: 1, sku: 'S-1', name: 'M6 Vida', category_name: 'Bağlantı', quantity: 40, threshold: 10 }, { id: 2, sku: 'S-2', name: 'Eldiven', category_name: null, quantity: 0, threshold: 5 }] }) }; };
  assert.deepEqual(await sa.pullItems(ok), { ok: true, count: 2 });
  assert.equal(seen.u, 'https://app.example/api/v1/inventory/hive/items'); assert.equal(seen.key, 'k');
  assert.deepEqual(store.listSuperappItems().map((i) => [i.name, i.quantity, i.threshold]), [['Eldiven', 0, 5], ['M6 Vida', 40, 10]]);
  assert.ok(store.superappItemsAt() > 0);
  const r500 = await sa.pullItems(async () => ({ ok: false, status: 503 }));
  assert.equal(r500.ok, false);
  const rBoom = await sa.pullItems(async () => { throw new Error('ağ yok'); });
  assert.equal(rBoom.ok, false);
  assert.equal(store.listSuperappItems().length, 2, 'the old copy stays when a pull fails');
  assert.equal((await sa.pullItems(async () => ({ ok: true, json: async () => ({ data: 'bozuk' }) }))).ok, false);
});


test('Hive keeps no stock or buy list of its own: the writers do nothing and the readers show the superapp copy', () => {
  store.replaceSuperappItems([{ id: 7, sku: 'S', name: 'M6 Vida', quantity: 40, threshold: 10 }]);
  store.replaceSuperappPurchases([{ id: 3, item: 'Tornavida', amount: '10 adet', status: 'OPEN', requested_by: 'Ayşe', group_label: 'Mekanik', created_at: new Date().toISOString(), closed_at: null }]);
  store.applyStock({ item: 'M6 Vida', change: 'set', quantity: 1 });
  store.addToBuy('g1', { item: 'Kablo' }); store.markBought('g1', { item: 'Tornavida' });
  assert.deepEqual(store.listStock().map((x) => [x.item, x.quantity, x.min_qty]), [['M6 Vida', 40, 10]]);
  assert.deepEqual(store.listPurchases().map((x) => [x.item, x.status, x.quantity, x.person]), [['Tornavida', 'alinacak', '10 adet', 'Ayşe']]);
});

test('a to-buy suggestion is not repeated while the superapp list has it open or it was just queued; stock arrivals are never merged', () => {
  store.db.exec('DELETE FROM superapp_outbox');
  store.replaceSuperappPurchases([{ id: 3, item: 'Tornavida', amount: '10 adet', status: 'OPEN', requested_by: '', group_label: '', created_at: new Date().toISOString(), closed_at: null }]);
  assert.equal(sa.enqueueFromUpdate('g1', { to_buy: [{ item: 'tornavida ' }] }), 0, 'already open on the superapp');
  assert.equal(sa.enqueueFromUpdate('g1', { to_buy: [{ item: 'Kablo' }] }), 1);
  assert.equal(sa.enqueueFromUpdate('g1', { to_buy: [{ item: 'kablo' }] }), 0, 'queued a moment ago');
  assert.equal(sa.enqueueFromUpdate('g1', { stock_updates: [{ item: 'Su', change: 'add', quantity: 5 }] }), 1);
  assert.equal(sa.enqueueFromUpdate('g1', { stock_updates: [{ item: 'Su', change: 'add', quantity: 5 }] }), 1, 'two deliveries are two events');
});

test('pullPurchases stores the superapp purchase list and keeps the old copy on failure', async () => {
  const good = async () => ({ ok: true, json: async () => ({ data: [{ id: 1, item: 'M6 Vida', amount: '20', status: 'OPEN', requested_by: 'A', group_label: 'G', created_at: '2026-12-15T10:00:00Z', closed_at: null }, { id: 2, item: 'Eldiven', amount: '', status: 'CLOSED', requested_by: '', group_label: '', created_at: '2026-12-14T10:00:00Z', closed_at: '2026-12-15T09:00:00Z' }] }) });
  assert.deepEqual(await sa.pullPurchases(good), { ok: true, count: 2 });
  assert.deepEqual(store.listPurchases().map((x) => [x.item, x.status]), [['M6 Vida', 'alinacak'], ['Eldiven', 'alindi']]);
  assert.equal((await sa.pullPurchases(async () => ({ ok: false, status: 404 }))).ok, false);
  assert.equal(store.listPurchases().length, 2);
});

test('one purchase said once makes one suggestion: a "bought" never also sends the same item as "stock arrived"', () => {
  store.db.exec('DELETE FROM superapp_outbox; DELETE FROM superapp_purchases');
  const n = sa.enqueueFromUpdate('g1', {
    bought: [{ item: 'M5 fiber', quantity: '25 adet' }],
    stock_updates: [{ item: 'm5 fiber', change: 'add', quantity: 25, unit: 'adet' }, { item: 'Eldiven', change: 'add', quantity: 2 }],
  });
  const kinds = store.db.prepare('SELECT payload FROM superapp_outbox ORDER BY id').all().map((r) => { const b = JSON.parse(r.payload).body; return `${b.kind}:${b.item_text}`; });
  assert.equal(n, 2);
  assert.deepEqual(kinds, ['ADD:Eldiven', 'BOUGHT:M5 fiber'], 'only the unrelated arrival stays an ADD');
});
