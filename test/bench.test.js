import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CASES, score, parseQty } from '../scripts/bench-lib.js';

const empty = { to_buy: [], bought: [], stock_updates: [], emergencies_new: [], todos_new: [] };
const byText = (t) => CASES.find((c) => c.text === t);

test('parseQty reads number and unit', () => {
  assert.deepEqual(parseQty('25 adet'), { n: 25, unit: 'adet' });
  assert.deepEqual(parseQty('5 topu'), { n: 5, unit: 'topu' });
  assert.deepEqual(parseQty(null), { n: null, unit: null });
});

test('scoring: the exact failures seen in production are caught', () => {
  const c = byText('beş tane m6 alyan alınacak');
  assert.ok(score(c, { ...empty, to_buy: [{ item: 'M6 alyan', quantity: '5 adet' }] }).ok);
  const bad = score(c, { ...empty, to_buy: [{ item: 'M6 alyan', quantity: '5 topu' }] });
  assert.ok(!bad.ok && /birim "topu"/.test(bad.why.join()));
  assert.ok(!score(c, { ...empty, to_buy: [{ item: 'M6', quantity: '5 adet' }] }).ok, 'a shortened name is wrong');
  const fib = byText('25 adet m5 fiberli alınacak');
  assert.ok(!score(fib, { ...empty, to_buy: [{ item: 'M5 fiber', quantity: '25 adet' }] }).ok, 'fiber is not fiberli');
});

test('scoring: bought, stock, emergencies, todos and quiet messages', () => {
  const b = byText('beş tane m6 alyan alındı');
  assert.ok(score(b, { ...empty, bought: [{ item: 'M6 alyan', quantity: '5 adet' }], stock_updates: [{ item: 'M6 alyan', change: 'add', quantity: 5 }] }).ok, 'the automatic stock add after "bought" is allowed');
  assert.ok(!score(b, { ...empty, bought: [{ item: 'M6', quantity: '5' }] }).ok);
  assert.ok(score(byText('pil kalmadı'), { ...empty, stock_updates: [{ item: 'Pil', change: 'out', quantity: null }] }).ok);
  assert.ok(!score(byText('pil kalmadı'), { ...empty, to_buy: [{ item: 'Pil', quantity: null }] }).ok);
  assert.ok(score(byText('depoda su kaçağı var, acil gelin'), { ...empty, emergencies_new: [{ title: 'Su kaçağı' }] }).ok);
  assert.ok(!score(byText('yangın gibi bir atmosfer vardı dün maçta'), { ...empty, emergencies_new: [{ title: 'Yangın' }] }).ok, 'a figure of speech is not an emergency');
  assert.ok(score(byText('günaydın herkese'), empty).ok);
  assert.ok(score(byText('yarın sabah 10da toplantı var unutmayın'), { ...empty, todos_new: [{ text: 'Toplantı' }] }).ok);
});

test('every case is satisfiable: an exact answer scores as correct', () => {
  for (const c of CASES) {
    const u = { ...empty, to_buy: (c.to_buy || []).map((x) => ({ item: x.item, quantity: x.n != null ? `${x.n} ${x.unit || ''}`.trim() : null })),
      bought: (c.bought || []).map((x) => ({ item: x.item, quantity: x.n != null ? `${x.n} ${x.unit || ''}`.trim() : null })),
      stock_updates: (c.stock || []).map((x) => ({ item: x.item, change: x.change, quantity: x.n ?? null })),
      emergencies_new: c.emergency ? [{ title: 'x' }] : [], todos_new: c.todo ? [{ text: 'x' }] : [] };
    const r = score(c, u);
    assert.ok(r.ok, `${c.text}: ${r.why.join('; ')}`);
  }
});
