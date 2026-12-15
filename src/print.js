// Rapor yazdırma: panel verisinden tek sayfalık A4 PDF üretir ve ağdaki yazıcıya IPP ile gönderir (HP Color LaserJet MFP M183fw PDF'i doğrudan basar).
// Açık olması için PRINTER_URL gerekir (örn. ipp://192.168.1.191/ipp/print). Ham mesaj metni rapora girmez: sadece başlıklar, kalemler, sayılar.
// PRINT_DAILY_HOUR (İstanbul saati) verilirse her gün o saatten sonra bir kez otomatik basılır; verilmezse sadece istenince basılır.
import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import http from 'node:http';
import * as store from './db.js';
import { beep } from './beep.js';

const FONTS = [
  [process.env.REPORT_FONT, process.env.REPORT_FONT_BOLD],
  ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'],
  ['/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf', '/usr/share/fonts/dejavu-sans-fonts/DejaVuSans-Bold.ttf'],
  ['/usr/share/fonts/TTF/DejaVuSans.ttf', '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf'],
];
const printerUrl = () => process.env.PRINTER_URL || '';
export const printEnabled = () => !!printerUrl();

const tr = (d) => new Date(d).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'short' });
const day = (d) => new Date(d).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' });
const SEV = { kritik: 'KRİTİK', yuksek: 'YÜKSEK', orta: 'ORTA' };

export function reportData() {
  const d = store.daySummary();
  return {
    now: Date.now(),
    ozet: d,
    acil: store.openEmergencies(),
    alinacak: store.listPurchases().filter((p) => p.status === 'alinacak'),
    stok: d.az_stok,
    envanter: store.listSuperappItems(),
    envanterAt: store.superappItemsAt(),
    isler: store.openTodos(),
  };
}

export function renderReport(data = reportData()) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: 'Balta Hive Raporu', Author: 'Balta Hive' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
    const font = FONTS.find(([r, b]) => r && b && fs.existsSync(r) && fs.existsSync(b));
    if (font) { doc.registerFont('R', font[0]); doc.registerFont('B', font[1]); } else { doc.registerFont('R', 'Helvetica'); doc.registerFont('B', 'Helvetica-Bold'); }
    const fix = (s) => font ? String(s ?? '') : String(s ?? '').replace(/[çÇğĞıİöÖşŞüÜ]/g, (c) => ({ ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U' })[c]);
    const W = doc.page.width - 80;
    const need = (h) => { if (doc.y + h > doc.page.height - 60) doc.addPage(); };
    const h = (text, color = '#1a1a2e') => { need(40); doc.moveDown(0.8); doc.font('B').fontSize(12).fillColor(color).text(fix(text), 40, doc.y); doc.moveTo(40, doc.y + 2).lineTo(40 + W, doc.y + 2).strokeColor(color).lineWidth(0.8).stroke(); doc.moveDown(0.4); };
    const row = (left, right = '', opts = {}) => {
      need(16);
      const y = doc.y;
      if (opts.box) doc.rect(41, y + 2, 7, 7).lineWidth(0.7).strokeColor('#444').stroke();
      if (opts.tick) doc.moveTo(41, y + 6).lineTo(44, y + 9).lineTo(49, y + 1).lineWidth(1).strokeColor('#27ae60').stroke();
      doc.font(opts.bold ? 'B' : 'R').fontSize(10).fillColor(opts.color || '#111').text(fix(left), 52, y, { width: W - 150, lineBreak: true });
      const endY = doc.y;
      if (right) doc.font('R').fontSize(9).fillColor(opts.rightColor || '#555').text(fix(right), 40 + W - 140, y, { width: 140, align: 'right' });
      doc.y = Math.max(endY, y + 13);
    };
    const none = (t = 'Yok') => { doc.font('R').fontSize(10).fillColor('#888').text(fix(t), 52); };

    doc.font('B').fontSize(20).fillColor('#1a1a2e').text('Balta Hive Raporu', 40, 40);
    doc.font('R').fontSize(10).fillColor('#555').text(fix(`${day(data.now)}  ·  ${tr(data.now)} itibarıyla`), 40);
    const o = data.ozet;
    doc.moveDown(0.6);
    const stats = [[data.acil.length, 'açık acil', data.acil.length ? '#c0392b' : '#27ae60'], [o.acil_yeni.length, 'bugün yeni acil', '#333'], [data.alinacak.length, 'alınacak', '#333'], [data.stok.length, 'az / biten stok', data.stok.length ? '#d35400' : '#27ae60'], [data.isler.length, 'açık iş', '#333'], [o.mesaj, 'bugün mesaj', '#333']];
    const bw = W / stats.length, y0 = doc.y;
    stats.forEach(([n, label, color], i) => {
      doc.roundedRect(40 + i * bw + 2, y0, bw - 4, 44, 4).fillAndStroke('#f4f5f8', '#d8dbe3');
      doc.font('B').fontSize(18).fillColor(color).text(String(n), 40 + i * bw + 2, y0 + 5, { width: bw - 4, align: 'center' });
      doc.font('R').fontSize(7.5).fillColor('#555').text(fix(label), 40 + i * bw + 2, y0 + 30, { width: bw - 4, align: 'center' });
    });
    doc.y = y0 + 52;

    h(`Açık acil durumlar (${data.acil.length})`, '#c0392b');
    if (!data.acil.length) none('Açık acil durum yok.');
    data.acil.forEach((e) => row(`[${SEV[e.severity] || e.severity}] ${e.title}`, `${e.group_name || ''} · ${tr(e.created_at)}`, { bold: e.severity === 'kritik', color: e.severity === 'kritik' ? '#c0392b' : '#111' }));

    h(`Alınacaklar (${data.alinacak.length})`);
    if (!data.alinacak.length) none('Alınacak bir şey yok.');
    data.alinacak.forEach((p) => row(`${p.item}${p.quantity ? ` — ${p.quantity}` : ''}`, [p.person, p.group_name].filter(Boolean).join(' · '), { box: true }));

    h(`Az kalan / biten stok (${data.stok.length})`, '#d35400');
    if (!data.stok.length) none('Stok durumu iyi.');
    data.stok.forEach((s) => row(`${s.item}`, s.quantity === 0 ? 'bitti' : `${s.quantity ?? '?'} ${s.unit || ''}${s.min_qty != null ? ` (en az ${s.min_qty})` : ''}`, { rightColor: s.quantity === 0 ? '#c0392b' : '#555' }));

    const azEnv = (data.envanter || []).filter((i) => i.quantity === 0 || (i.threshold > 0 && i.quantity <= i.threshold));
    if (data.envanter?.length) {
      h(`Envanter (süper uygulama): az / biten (${azEnv.length} / ${data.envanter.length} kalem)`, '#d35400');
      if (!azEnv.length) none('Eşik altında kalem yok.');
      azEnv.slice(0, 30).forEach((i) => row(i.name, i.quantity === 0 ? 'bitti' : `${i.quantity} adet (eşik ${i.threshold})`, { rightColor: i.quantity === 0 ? '#c0392b' : '#555' }));
      doc.font('R').fontSize(8).fillColor('#888').text(fix(`Envanter ${tr(data.envanterAt)} tarihinde alındı.`), 52);
    }

    h(`Açık işler (${data.isler.length})`);
    if (!data.isler.length) none('Açık iş yok.');
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date(data.now));
    data.isler.forEach((t) => { const late = t.due && String(t.due).slice(0, 10) < today; row(t.text, [t.person, t.due ? `son: ${String(t.due).slice(0, 10)}${late ? ' (GECİKTİ)' : ''}` : ''].filter(Boolean).join(' · '), { rightColor: late ? '#c0392b' : '#555', color: late ? '#c0392b' : '#111', box: true }); });

    h('Bugün yapılanlar');
    const done = [...o.alinan.map((p) => `Alındı: ${p.item}${p.quantity ? ` (${p.quantity})` : ''}`), ...o.is_yapilan.map((t) => `Bitti: ${t.text}`), ...o.acil_cozulen.map((e) => `Acil çözüldü: ${e.title}`)];
    if (!done.length) none('Bugün kaydedilen bir şey yok.');
    done.slice(0, 25).forEach((t) => row(t, '', { tick: true }));
    doc.end();
  });
}

// ---- IPP Print-Job (RFC 8011): bağımlılık gerektirmez
const be16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const be32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const attr = (tag, name, value) => Buffer.concat([Buffer.from([tag]), be16(name.length), Buffer.from(name), be16(value.length), value]);
const str = (tag, name, v) => attr(tag, name, Buffer.from(v, 'utf8'));
export function ippPrintJob(pdf, { uri, user = 'balta-hive', title = 'Balta Hive Raporu', copies = 1, op = 0x0002, format = 'application/pdf' }) {
  return Buffer.concat([
    Buffer.from([2, 0]), be16(op), be32(1), Buffer.from([0x01]),
    str(0x47, 'attributes-charset', 'utf-8'), str(0x48, 'attributes-natural-language', 'en'), str(0x45, 'printer-uri', uri),
    str(0x42, 'requesting-user-name', user), str(0x42, 'job-name', title), str(0x49, 'document-format', format),
    ...(copies > 1 ? [Buffer.from([0x02]), attr(0x21, 'copies', be32(Math.min(copies, 5)))] : []), // 1 kopya için hiç gönderilmez: bu yazıcı fazladan öznitelikte işi iptal ediyordu
    Buffer.from([0x03]), pdf,
  ]);
}
export function parseIppResponse(buf) {
  const status = buf.readUInt16BE(2);
  let jobId = null, message = '';
  let i = 8;
  while (i < buf.length && buf[i] !== 0x03) {
    if (buf[i] <= 0x05) { i++; continue; }
    const nl = buf.readUInt16BE(i + 1); const name = buf.toString('utf8', i + 3, i + 3 + nl);
    const vl = buf.readUInt16BE(i + 3 + nl); const v = buf.subarray(i + 5 + nl, i + 5 + nl + vl);
    if (name === 'job-id' && vl === 4) jobId = v.readUInt32BE();
    if (name === 'status-message') message = v.toString('utf8');
    i += 5 + nl + vl;
  }
  return { status, ok: status < 0x0100, jobId, message };
}

// Bu yazıcı Content-Length'li IPP isteğindeki işi anında iptal ediyor ("aborted-by-system"); CUPS gibi parçalı (chunked) gönderim şart.
export function ippPost(uri, body) {
  const u = new URL(uri.replace(/^ipp/, 'http'));
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port || 80, path: u.pathname, method: 'POST', timeout: 30_000, headers: { 'Content-Type': 'application/ipp', 'Transfer-Encoding': 'chunked', 'User-Agent': 'Balta-Hive/1 IPP/2.0' } }, (res) => {
      const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => { try { resolve(parseIppResponse(Buffer.concat(c))); } catch (e) { reject(new Error(`yazıcı yanıtı anlaşılamadı (HTTP ${res.statusCode})`)); } });
    });
    req.on('timeout', () => req.destroy(new Error('yazıcı zaman aşımı')));
    req.on('error', reject);
    req.write(body); req.end();
  });
}

// Yazıcının kuru denemesi (Validate-Job): iş kabul edilir mi diye sorar, kağıt basmaz.
export async function checkPrinter() {
  if (!printEnabled()) throw new Error('PRINTER_URL yok');
  const uri = printerUrl();
  return ippPost(uri, ippPrintJob(Buffer.alloc(0), { uri, op: 0x0004 }));
}

// Bu HP yazıcının kendi PDF yorumlayıcısı (gömülü TrueType yazı tipi) işi "aborted-by-system" ile iptal ediyor. Ghostscript ile PCL XL'e çevirip gönderiyoruz:
// yazıcı onu yerel olarak anlar. gs yoksa ya da PRINT_FORMAT=pdf ise PDF gider.
export function toPclXl(pdf) {
  return new Promise((resolve, reject) => {
    const gs = spawn('gs', ['-q', '-dNOPAUSE', '-dBATCH', '-dSAFER', '-sDEVICE=pxlcolor', '-sPAPERSIZE=a4', '-r600', '-sOutputFile=-', '-'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = []; let err = '';
    gs.stdout.on('data', (c) => out.push(c)); gs.stderr.on('data', (c) => { err += c; });
    gs.on('error', reject);
    gs.on('close', (code) => (code === 0 && out.length ? resolve(Buffer.concat(out)) : reject(new Error(`gs ${code} ${err.slice(0, 200)}`))));
    gs.stdin.on('error', () => {}); gs.stdin.end(pdf);
  });
}
export async function jobBody(pdf) {
  if ((process.env.PRINT_FORMAT || 'pclxl') === 'pdf') return { data: pdf, format: 'application/pdf' };
  try { return { data: await toPclXl(pdf), format: 'application/vnd.hp-PCLXL' }; } catch (e) { console.warn('[yazıcı] PCL XL çevirisi yapılamadı, PDF gönderiliyor:', e.message); return { data: pdf, format: 'application/pdf' }; }
}

let lastPrint = 0;
export async function printReport({ copies = 1, user = 'balta-hive', force = false } = {}) {
  if (!printEnabled()) throw new Error('Yazıcı tanımlı değil (.env içinde PRINTER_URL yok).');
  if (!force && Date.now() - lastPrint < 20_000) throw new Error('Az önce bir rapor gönderildi, birkaç saniye bekleyin.');
  lastPrint = Date.now();
  const pdf = await renderReport();
  const uri = printerUrl();
  const { data, format } = await jobBody(pdf);
  const out = await ippPost(uri, ippPrintJob(data, { uri, user, copies, format }));
  if (!out.ok) { beep('warn'); throw new Error(`Yazıcı reddetti (0x${out.status.toString(16)}) ${out.message}`); }
  store.addLog(null, 'rapor', `🖨 Rapor yazdırıldı (${user}, iş #${out.jobId})`);
  return { jobId: out.jobId, bytes: data.length, format };
}

export function maybePrintDaily(now = new Date()) {
  if (!printEnabled() || process.env.PRINT_DAILY_HOUR == null || process.env.PRINT_DAILY_HOUR === '') return false;
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', hour12: false }).format(now));
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(now);
  if (hour < Number(process.env.PRINT_DAILY_HOUR) || store.getSetting('print_daily_last') === today) return false;
  store.setSetting('print_daily_last', today); // başarısız olsa da gün içinde tekrar tekrar basmaz
  printReport({ user: 'otomatik', force: true }).catch((e) => console.error('[yazıcı] günlük rapor:', e.message));
  return true;
}
