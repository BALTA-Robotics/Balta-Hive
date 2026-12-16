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

test('stock and list questions are answered straight from the superapp copy, never by the model', async () => {
  const { stokCevabi, listeCevabi } = await import('../src/ai.js');
  const stock = [{ item: 'Düz Tornavida', quantity: 15, min_qty: null, unit: 'adet' }, { item: 'Rico Yıldız Tornavida', quantity: 0, min_qty: null }, { item: 'Düz Uçlu Tornavida', quantity: 3, min_qty: 5 }, { item: 'M6 Vida', quantity: 40, min_qty: 10 }];
  const at = Date.now();
  assert.match(stokCevabi('tornavida kaç tane var', stock, at), /Düz Tornavida: 15 adet.*Rico Yıldız Tornavida: bitti.*Düz Uçlu Tornavida: 3 adet \(azaldı\)/);
  assert.match(stokCevabi('vida kaç tane', stock, at), /M6 Vida: 40 adet/);
  assert.doesNotMatch(stokCevabi('vida kaç tane', stock, at), /Tornavida/, '"vida" must not match inside "tornavida"');
  assert.match(stokCevabi('eldiven kaç tane var', stock, at), /"eldiven" adlı bir kalem bulunamadı/);
  assert.match(stokCevabi('stokta neler var', stock, at), /4 kalem kayıtlı.*Biten: Rico Yıldız Tornavida.*Azalan: Düz Uçlu Tornavida \(3\)/);
  assert.equal(stokCevabi('bugün neler yapılacak', stock, at), null);
  assert.match(stokCevabi('stok var mı', [], 0), /henüz alınamadı/);
  const buy = [{ item: 'Kablo', status: 'alinacak', quantity: '5 m', person: 'Ayşe' }, { item: 'Eldiven', status: 'alindi', quantity: '' }];
  assert.match(listeCevabi('alınacaklar neler', buy, at), /Kablo 5 m \(Ayşe\)/);
  assert.match(listeCevabi('alınanlar', buy, at), /Eldiven/);
  assert.match(listeCevabi('alınacaklar neler', buy, 0), /henüz alınamadı/);
  assert.equal(listeCevabi('yapılacaklar neler', buy, at), null);
});

test('item matching keeps numbers and meaning suffixes apart, but still merges plurals and typos', async () => {
  const { sameItem } = await import('../src/ai.js');
  assert.equal(sameItem('m5 fiberli', 'm5 fiber'), false, '"fiberli" is another product than "fiber"');
  assert.equal(sameItem('M5 vida', 'M6 vida'), false, 'the number is part of the name');
  assert.equal(sameItem('20x40 profil', '20x20 profil'), false);
  assert.equal(sameItem('m5 fiberli somun', 'M5 Fiberli Somun'), true);
  assert.equal(sameItem('Eldiven', 'Eldivenler'), true);
  assert.equal(sameItem('Boy', 'Boya'), true);
  assert.equal(sameItem('tornavda', 'tornavida'), true);
  assert.equal(sameItem('çimento', 'cimento'), true);
  assert.equal(sameItem('M6 vidalar', 'M6 vida'), true, 'plurals still merge when the numbers agree');
  assert.equal(sameItem('Boya', 'Boyalı'), false);
});

test('units: a made-up unit ("5 topu" for "beş tane") becomes adet; real units said in the text stay', async () => {
  const { normUnit } = await import('../src/ai.js');
  assert.equal(normUnit('topu', 'beş tane m6 alyan alınacak'), 'adet');
  assert.equal(normUnit('tane', 'beş tane m6 alyan alınacak'), 'adet');
  assert.equal(normUnit('adet', '25 adet m5 fiberli alınacak'), 'adet');
  assert.equal(normUnit('torba', '3 torba çimento lazım'), 'torba');
  assert.equal(normUnit('top', 'iki top kablo alınacak'), 'top');
  assert.equal(normUnit('top', 'beş tane m6 alyan alınacak'), 'adet', 'a unit that is not in the message is not trusted');
  assert.equal(normUnit('kutu', '3 torba çimento lazım'), 'torba', 'the unit the person actually said wins');
  assert.equal(normUnit(null, 'bir şey'), null);
});

test('a bought message finds the open to-buy row named in full, even if the model shortened the item', async () => {
  const { openRowInText } = await import('../src/ai.js');
  const rows = [{ id: 1, item: 'M6' }, { id: 2, item: 'M6 alyan' }, { id: 3, item: 'M5 fiberli' }];
  assert.equal(openRowInText(rows, 'beş tane m6 alyan alındı').id, 2, 'the longest row that is fully in the message');
  assert.equal(openRowInText(rows, '25 adet m5 fiberli alındı').id, 3);
  assert.equal(openRowInText(rows, '25 adet m5 fiber alındı'), null, 'fiber alone is not fiberli');
  assert.equal(openRowInText(rows, 'vida aldık'), null);
  assert.equal(openRowInText([], 'm6 alyan alındı'), null);
  assert.equal(openRowInText([{ id: 9, item: 'M5 fiber' }], '25 adet m5 fiberli alındı'), null, 'a -li tail is another product');
  assert.equal(openRowInText([{ id: 9, item: 'M6 alyan' }], 'beş tane m6 alyanlar alındı').id, 9, 'plain suffixes still match');
});

test('a bought message without a model quantity takes the amount from the message, else from the open row', async () => {
  const { qtyInText } = await import('../src/ai.js');
  assert.equal(qtyInText('çimentoyu aldım, 20 torba'), '20 torba');
  assert.equal(qtyInText('25 adet m5 fiberli alındı'), '25 adet');
  assert.equal(qtyInText('5 tane vida alındı'), '5 adet');
  assert.equal(qtyInText('m6 alyan 5 adet, bant 3 koli alındı'), null, 'two amounts: cannot tell which is which');
  assert.equal(qtyInText('çimentoyu aldım'), null);
});
