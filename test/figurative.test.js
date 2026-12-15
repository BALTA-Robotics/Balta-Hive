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
