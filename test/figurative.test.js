import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.BALTA_DATA_DIR = (await import('node:fs')).mkdtempSync((await import('node:os')).tmpdir() + '/hive-fig-');
const { isFigurative } = await import('../src/ai.js');
const lc = (s) => s.toLocaleLowerCase('tr-TR');

test('figurative, past or sports talk is not an emergency', () => {
  for (const m of ['dün akşam maçta yangın gibi bir atmosfer vardı', 'bu film patlama dolu', 'ortalık bomba gibi, ne kadar sıcak', 'geçen hafta su baskını olmuştu', 'bu sezonki final tam bir patlama oldu, çok eğlendik']) assert.equal(isFigurative(lc(m)), true, m);
});
test('real alarms stay alarms, even with a figurative word in them', () => {
  for (const m of ['ACİL! atölyede yangın çıktı, herkes çıksın', 'su kaçağı var, zemin su doldu, acil bakın', 'gaz kokusu var, girmeyin', 'sanki gaz kokusu var gibi', 'yangın var! imdat', 'maç salonunda yangın çıktı acil yardım']) assert.equal(isFigurative(lc(m)), false, m);
});

test('an answer that repeats prompt-example items absent from the real records is rejected', async () => {
  const { uydurmaVar } = await import('../src/ai.js');
  assert.equal(uydurmaVar('Stokta somun, pil, lehim teli ve tornavida bulunmamaktadır.', 'STOK:\n(yok)\n\nALINACAKLAR:\n- Tornavida 10 adet'), true);
  assert.equal(uydurmaVar('Stokta 50 adet somun var.', 'STOK:\n- Somun: elde 50 adet var'), false);
  assert.equal(uydurmaVar('Alınacaklarda tornavida var.', 'ALINACAKLAR:\n- Tornavida'), false);
});

test('ask: a 254-item inventory is cut down to the relevant and the low items', async () => {
  const { stokIcinSec } = await import('../src/ai.js');
  const stock = Array.from({ length: 250 }, (_, i) => ({ item: `Parça ${i}`, quantity: 20, min_qty: 5, unit: 'adet' }))
    .concat([{ item: 'M6 Vida', quantity: 40, min_qty: 10, unit: 'adet' }, { item: 'Eldiven', quantity: 0, min_qty: 5, unit: 'adet' }, { item: 'Lehim teli', quantity: 3, min_qty: 5, unit: 'adet' }]);
  const byName = stokIcinSec(stock, 'vida kaç tane var');
  assert.deepEqual(byName.lines.map((l) => l.split(':')[0]), ['- M6 Vida']);
  const general = stokIcinSec(stock, 'stokta neler var');
  assert.equal(general.lines.length, 2); assert.ok(general.lines.some((l) => l.includes('HİÇ KALMADI')) && general.lines.some((l) => l.includes('azaldı')));
  assert.equal(general.kisaltildi, true);
});
