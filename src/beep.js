// Sesli bildirim: ekranı olmayan sunucu, PC hoparlöründen (konsol zili) konuşur. Sesin kendisi balta-beep programındadır (ayrı depo: BALTA-Robotics/balta-beep;
// kök yetkisi ister, sudo kuralını onun install.sh'si kurar). Burada sadece "ne oldu" söylenir; program yoksa ya da BALTA_BEEP=0 ise hiçbir şey olmaz.
// Eski ad hive-beep ve HIVE_BEEP_* değişkenleri de çalışır. Ayrıca data/status.env dosyasına durumu yazar: açılış raporu (balta-beep report) WhatsApp ve süper uygulama durumunu buradan okur.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BIN = () => process.env.BALTA_BEEP_BIN || process.env.HIVE_BEEP_BIN || (fs.existsSync('/usr/local/bin/balta-beep') ? '/usr/local/bin/balta-beep' : '/usr/local/bin/hive-beep');
const FILE = () => path.join(process.env.BALTA_DATA_DIR || path.resolve('data'), 'status.env');

export function beep(name) {
  if (process.env.BALTA_BEEP === '0' || process.env.HIVE_BEEP === '0' || !fs.existsSync(BIN())) return false;
  try {
    const viaSudo = process.getuid?.() !== 0 && process.env.BALTA_BEEP_SUDO !== '0' && process.env.HIVE_BEEP_SUDO !== '0';
    const child = viaSudo ? spawn('sudo', ['-n', BIN(), name], { stdio: 'ignore', detached: true }) : spawn(BIN(), [name], { stdio: 'ignore', detached: true, env: { ...process.env, BALTA_BEEP_NOROOT: '1', HIVE_BEEP_NOROOT: '1' } });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch { return false; }
}

// key=value satırları; sadece verilen anahtar değişir
export function setStatus(key, value) {
  try {
    const file = FILE();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const map = new Map();
    for (const line of (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').split('\n')) {
      const i = line.indexOf('=');
      if (i > 0) map.set(line.slice(0, i), line.slice(i + 1));
    }
    map.set(key, String(value));
    map.set('updated', String(Date.now()));
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, [...map].map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
    fs.renameSync(tmp, file);
  } catch { /* durum dosyası yazılamıyorsa Balta yine çalışır */ }
}

// WhatsApp durumu: starting | qr | linked | lost | logout. Aynı durum tekrar gelirse ses çalmaz (QR her ~20 sn'de yenilenir, bağlantı kopup gelirken titrer).
let wa = 'starting';
let reminder = null;
export function waState(next) {
  if (next === wa) return;
  const prev = wa;
  wa = next;
  setStatus('whatsapp', next);
  if (next === 'linked') beep('wa-ok');
  else if (next === 'qr') beep('wa-qr');
  else if (next === 'lost' && prev === 'linked') beep('wa-lost'); // açılıştaki ilk bağlanma denemesi "koptu" sayılmaz
  else if (next === 'logout') beep('wa-logout');
  if (next === 'qr' && !reminder) { reminder = setInterval(() => wa === 'qr' && beep('wa-qr'), 15 * 60_000); reminder.unref?.(); }
  if (next !== 'qr' && reminder) { clearInterval(reminder); reminder = null; }
}
export const waCurrent = () => wa;
