import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'balta-beep-test-'));
const log = path.join(dir, 'beeps.log');
const fake = path.join(dir, 'fake-beep');
fs.writeFileSync(fake, `#!/bin/sh\necho "$1" >> ${log}\n`, { mode: 0o755 });
process.env.BALTA_BEEP_BIN = fake;
process.env.BALTA_BEEP_SUDO = '0';
process.env.BALTA_DATA_DIR = path.join(dir, 'data');
process.env.SUPERAPP_URL = 'https://app.example/api/v1';
process.env.SUPERAPP_HIVE_KEY = 'k';

const beepMod = await import('../src/beep.js');
const store = await import('../src/db.js');
const sa = await import('../src/superapp.js');

const played = async () => { await new Promise((r) => setTimeout(r, 300)); const t = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []; fs.rmSync(log, { force: true }); return t; };

test('WhatsApp states make one sound per change, not per event', async () => {
  beepMod.waState('lost'); // the first connection attempt of a boot is not "lost"
  assert.deepEqual(await played(), []);
  beepMod.waState('qr'); beepMod.waState('qr'); beepMod.waState('qr'); // the QR refreshes every ~20 s
  assert.deepEqual(await played(), ['wa-qr']);
  beepMod.waState('linked');
  assert.deepEqual(await played(), ['wa-ok']);
  beepMod.waState('lost'); beepMod.waState('lost');
  assert.deepEqual(await played(), ['wa-lost']);
  beepMod.waState('linked');
  assert.deepEqual(await played(), ['wa-ok']);
  beepMod.waState('logout');
  assert.deepEqual(await played(), ['wa-logout']);
  assert.equal(fs.readFileSync(path.join(dir, 'data', 'status.env'), 'utf8').includes('whatsapp=logout'), true);
});

test('the status file keeps every key and rewrites only the one that changed', () => {
  beepMod.setStatus('superapp', 'ok');
  beepMod.setStatus('whatsapp', 'linked');
  beepMod.setStatus('superapp', 'fail');
  const lines = fs.readFileSync(path.join(dir, 'data', 'status.env'), 'utf8').trim().split('\n');
  assert.ok(lines.includes('superapp=fail') && lines.includes('whatsapp=linked'));
  assert.equal(lines.filter((l) => l.startsWith('superapp=')).length, 1);
  assert.equal(lines.filter((l) => l.startsWith('updated=')).length, 1);
});

test('no sound program or BALTA_BEEP=0 means silence and no error', () => {
  process.env.BALTA_BEEP = '0';
  assert.equal(beepMod.beep('wa-ok'), false);
  delete process.env.BALTA_BEEP;
  process.env.HIVE_BEEP = '0'; // the old name still switches it off
  assert.equal(beepMod.beep('wa-ok'), false);
  delete process.env.HIVE_BEEP;
  process.env.BALTA_BEEP_BIN = path.join(dir, 'missing');
  assert.equal(beepMod.beep('wa-ok'), false);
  process.env.BALTA_BEEP_BIN = fake;
});

test('the old HIVE_BEEP_BIN variable still points at the program', async () => {
  delete process.env.BALTA_BEEP_BIN;
  process.env.HIVE_BEEP_BIN = fake;
  process.env.HIVE_BEEP_SUDO = '0';
  process.env.BALTA_BEEP_SUDO = '0';
  assert.equal(beepMod.beep('wa-ok'), true);
  assert.deepEqual(await played(), ['wa-ok']); // also clears the log for the next test
  delete process.env.HIVE_BEEP_BIN; delete process.env.HIVE_BEEP_SUDO;
  process.env.BALTA_BEEP_BIN = fake;
});

test('closing a critical or high emergency makes the calm sound; a medium one is silent', async () => {
  store.db.exec('DELETE FROM emergencies');
  const hi = Number(store.addEmergency(null, { title: 'Yangın', detail: 'd', severity: 'kritik' }));
  const mid = Number(store.addEmergency(null, { title: 'Musluk', detail: 'd', severity: 'orta' }));
  sa.resolveEmergency(mid, 'ok');
  assert.deepEqual(await played(), []);
  sa.resolveEmergency(hi, 'söndü');
  assert.deepEqual(await played(), ['emergency-resolved']);
});
