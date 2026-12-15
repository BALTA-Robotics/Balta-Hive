#!/usr/bin/env node
// Ollama modellerini Hive'ın GERÇEK analiz hattında karşılaştırır (aynı istemler, aynı kurallar, aynı denetimler).
// Kullanım (Mini PC'de, Hive çalışırken değil: bellek için `sudo systemctl stop balta` önerilir):
//   node scripts/model-bench.js --pull qwen2.5:3b qwen3:4b gemma3:4b-it-qat qwen2.5:7b
//   node scripts/model-bench.js --modes kural,akilli --reps 2 qwen3:4b
//   node scripts/model-bench.js --list          # test mesajlarını göster
// Her model hem "kural" (küçük model + Türkçe kurallar; şu an kullanılan) hem "akilli" (model kendisi karar verir) modunda denenir.
// Sonuç: tablo + bench-results/<tarih>.json (hangi mesajda ne yanlış gitti).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };

if (argv[0] !== '--child') process.env.BALTA_DATA_DIR ||= fs.mkdtempSync(path.join(os.tmpdir(), 'hive-bench-main-')); // ana süreç veritabanına dokunmaz
if (argv[0] === '--child') await child(); else await parent();

// ---------------------------------------------------------------- alt süreç: tek model + tek mod
async function child() {
  const { CASES, score } = await import('./bench-lib.js');
  const store = await import('../src/db.js');
  const { analyze, warmUp } = await import('../src/ai.js');
  const reps = Number(opt('--reps', 1));
  const warns = []; const w = console.warn; console.warn = (...a) => { warns.push(a.join(' ').slice(0, 160)); };
  const log = console.log; console.log = () => {};
  const out = { cases: [], coldMs: null };
  const t0 = Date.now();
  await analyze('bench@g.us', [{ id: 'w0', sender: 'Balta', text: 'merhaba', ts: Date.now() }]).catch(() => {});
  out.coldMs = Date.now() - t0; // model yükleme + ilk istem
  for (const c of CASES) {
    for (let r = 0; r < reps; r++) {
      store.replaceSuperappPurchases((c.open || []).map((o) => ({ id: o.id, item: o.item, amount: o.amount, status: 'OPEN', requested_by: 'Test', created_at: new Date().toISOString() })));
      const before = warns.length; const t = Date.now();
      let u, err = null;
      try { u = await analyze('bench@g.us', [{ id: `b${Math.random()}`, sender: 'Test', sender_jid: 'x@s.whatsapp.net', text: c.text, ts: Date.now() }]); } catch (e) { err = e.message; }
      const ms = Date.now() - t;
      const s = err ? { ok: false, why: [`hata: ${err}`] } : score(c, u);
      out.cases.push({ text: c.text, ok: s.ok, why: s.why, ms, warn: warns.slice(before).length });
    }
  }
  console.log = log; console.warn = w;
  console.log('@@RESULT@@' + JSON.stringify(out));
  process.exit(0);
}

// ---------------------------------------------------------------- ana süreç
async function parent() {
  const { CASES } = await import('./bench-lib.js');
  if (flag('--list')) { CASES.forEach((c, i) => console.log(`${String(i + 1).padStart(2)}. ${c.text}${c.open ? `   [açık: ${c.open.map((o) => o.item).join(', ')}]` : ''}`)); return; }
  const modes = opt('--modes', 'kural,akilli').split(',');
  const reps = opt('--reps', '1');
  const skip = new Set([opt('--modes'), opt('--reps')].filter(Boolean));
  const models = argv.filter((a) => !a.startsWith('--') && !skip.has(a));
  if (!models.length) models.push('qwen2.5:3b', 'qwen3:4b', 'gemma3:4b-it-qat', 'qwen2.5:7b');
  const results = [];
  for (const model of models) {
    if (flag('--pull')) { console.log(`\n▶ ollama pull ${model}`); if (spawnSync('ollama', ['pull', model], { stdio: 'inherit' }).status !== 0) { console.log('  indirilemedi, atlanıyor'); continue; } }
    for (const mode of modes) {
      process.stdout.write(`\n▶ ${model} · ${mode} modu `);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-bench-'));
      const env = { ...process.env, OLLAMA_MODEL: model, ANLAMA: mode, BALTA_DATA_DIR: dir, OLLAMA_WARMUP: '0', AI_PROVIDER: 'ollama', ...( /qwen3|r1/i.test(model) ? { OLLAMA_THINK: '0' } : {}) };
      const res = await new Promise((resolve) => {
        const p = spawn(process.execPath, [path.join(here, 'model-bench.js'), '--child', '--reps', reps], { env });
        let so = ''; let n = 0;
        p.stdout.on('data', (d) => { so += d; });
        p.stderr.on('data', () => { process.stdout.write('.'); n++; });
        p.on('close', () => { const m = so.split('\n').find((l) => l.startsWith('@@RESULT@@')); resolve(m ? JSON.parse(m.slice(10)) : null); });
        const tick = setInterval(() => process.stdout.write('·'), 15000); p.on('close', () => clearInterval(tick));
      });
      fs.rmSync(dir, { recursive: true, force: true });
      if (!res) { console.log('\n  sonuç alınamadı (model yok ya da Ollama kapalı?)'); continue; }
      const ok = res.cases.filter((c) => c.ok).length; const ms = res.cases.map((c) => c.ms).sort((a, b) => a - b);
      results.push({ model, mode, ok, total: res.cases.length, coldS: +(res.coldMs / 1000).toFixed(1), medianS: +(ms[Math.floor(ms.length / 2)] / 1000).toFixed(1), maxS: +(ms.at(-1) / 1000).toFixed(1), cases: res.cases });
      console.log(`\n  ${ok}/${res.cases.length} doğru · medyan ${(ms[Math.floor(ms.length / 2)] / 1000).toFixed(1)} sn`);
    }
  }
  if (!results.length) { console.log('\nHiç sonuç yok.'); return; }
  console.log('\n' + 'model'.padEnd(22) + 'mod'.padEnd(8) + 'doğru'.padEnd(9) + 'medyan sn'.padEnd(11) + 'en yavaş'.padEnd(10) + 'ilk istem sn');
  for (const r of results.sort((a, b) => b.ok - a.ok || a.medianS - b.medianS)) console.log(r.model.padEnd(22) + r.mode.padEnd(8) + `${r.ok}/${r.total}`.padEnd(9) + String(r.medianS).padEnd(11) + String(r.maxS).padEnd(10) + r.coldS);
  console.log('\nYanlışlar:');
  for (const r of results) { const bad = r.cases.filter((c) => !c.ok); if (!bad.length) continue; console.log(`\n  ${r.model} · ${r.mode}`); for (const c of bad) console.log(`   ✗ "${c.text}"\n       ${c.why.join('\n       ')}`); }
  fs.mkdirSync(path.join(here, '..', 'bench-results'), { recursive: true });
  const f = path.join(here, '..', 'bench-results', `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`);
  fs.writeFileSync(f, JSON.stringify(results, null, 2));
  console.log(`\nKaydedildi: ${f}`);
}
