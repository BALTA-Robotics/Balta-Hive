// Süper uygulama (Krotom/superapp) stok kontrolüne öneri gönderir.
// Yön: sadece Hive -> süper uygulama (dışarı bağlantı). Süper uygulama bir öneriyi onaylayana kadar stok değişmez.
// Gizlilik: mesaj metni gönderilmez; sadece ayıklanan ürün, miktar, grup adı ve gönderenin adı gider.
// Süper uygulamaya ulaşılamazsa öneri veritabanındaki kutuda bekler ve sonra tekrar denenir.
import crypto from 'node:crypto';
import * as store from './db.js';
import { beep, setStatus } from './beep.js';

const url = () => (process.env.SUPERAPP_URL || '').trim().replace(/\/+$/, '');
const key = () => (process.env.SUPERAPP_HIVE_KEY || '').trim();
export const enabled = () => Boolean(url() && key());

// Bu Hive kurulumunun kalıcı kimliği: önerilerin external_id'si bundan türer, böylece tekrar gönderim ikinci bir kayıt açmaz.
function instanceId() {
  let id = store.getSetting('superapp_instance');
  if (!id) { id = crypto.randomUUID().slice(0, 8); store.setSetting('superapp_instance', id); }
  return id;
}

// "20 torba" -> { quantity: 20, unit: 'torba' }; sayı yoksa miktar null.
export function parseQuantity(q) {
  if (q == null) return { quantity: null, unit: '' };
  if (typeof q === 'number') return { quantity: q, unit: '' };
  const m = String(q).trim().replace(',', '.').match(/^(\d+(?:\.\d+)?)\s*(.*)$/u);
  return m ? { quantity: Number(m[1]), unit: m[2].trim().slice(0, 40) } : { quantity: null, unit: '' };
}

const SUGGESTIONS = '/inventory/hive/suggestions';
const DAILY = '/inventory/hive/daily-summary';
const EMERGENCIES = '/inventory/hive/emergencies';
const STOCK_KIND = { set: 'SET', add: 'ADD', remove: 'REMOVE', out: 'SET' };

// apply() içinden çağrılır: bir analiz sonucundaki stok / alınacak / alındı kayıtlarını gönderim kutusuna koyar. Hata verirse analizi bozmaz.
// Aynı şey için art arda öneri gitmesin: süper uygulamada zaten açık bir alınacaklar satırı varsa TO_BUY gönderme; aynı tür+ürün son 12 saatte zaten kutudaysa (bekleyen ya da gönderilmiş)
// yine gönderme. (Hive artık kendi listesini tutmadığı için tekrar kontrolü burada.)
const norm = (x) => String(x || '').toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function isDuplicateSuggestion(kind, item) {
  const n = norm(item);
  if (!n) return true;
  if (kind !== 'TO_BUY' && kind !== 'BOUGHT') return false; // iki ayrı teslimat / sayım meşru olabilir: sadece alınacak/alındı tekrarları elenir
  if (kind === 'TO_BUY' && store.listPurchases().some((p) => p.status === 'alinacak' && norm(p.item) === n)) return true;
  return store.outboxRecent(Date.now() - 12 * 3600 * 1000).some((r) => { try { const b = JSON.parse(r.payload).body || {}; return b.kind === kind && norm(b.item_text) === n && r.status !== 'reddedildi'; } catch { return false; } });
}

export function enqueueFromUpdate(groupJid, u) {
  if (!enabled()) return 0;
  const group = store.groupName(groupJid) || '';
  let n = 0;
  const add = (kind, item, quantity, unit, sender) => {
    if (!item || isDuplicateSuggestion(kind, item)) return;
    try {
      const id = store.outboxAdd({ path: SUGGESTIONS, body: { kind, item_text: String(item).slice(0, 200), quantity, unit: unit || '', group_label: group.slice(0, 150), sender_name: (sender || '').slice(0, 150), source_note: '' } });
      n++;
    } catch (e) { console.error('[superapp] kutuya eklenemedi:', e.message); }
  };
  // "25 adet vida alındı" hem 'alındı' hem 'stok geldi' diye ayrışır; süper uygulamada bir 'alındı' önerisi onaylanınca zaten stok artar. İkisi de gitseydi onaylanınca stok iki kez artardı.
  const boughtNow = new Set((u.bought || []).map((p) => norm(p.item)));
  for (const s of u.stock_updates || []) {
    const kind = STOCK_KIND[s.change];
    if (!kind) continue;
    if (kind === 'ADD' && boughtNow.has(norm(s.item))) continue;
    add(kind, s.item, s.change === 'out' ? 0 : s.quantity ?? null, s.unit, '');
  }
  for (const p of u.to_buy || []) { const q = parseQuantity(p.quantity); add('TO_BUY', p.item, q.quantity, q.unit, p.person); }
  for (const p of u.bought || []) { const q = parseQuantity(p.quantity); add('BOUGHT', p.item, q.quantity, q.unit, p.person); }
  return n;
}

// ---------- günlük özet ----------
const istanbulDate = (d = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(d);
const istanbulHour = (d = new Date()) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', hour12: false }).format(d)) % 24;
const clip = (v, n) => String(v ?? '').slice(0, n);

// Bugünün özeti, süper uygulamanın beklediği biçimde: başlıklar, ürün adları ve sayılar. Mesaj metni, "detay" alanı ve gönderen adları yok.
export function buildDailySummary(date = istanbulDate()) {
  const d = store.daySummary();
  return {
    date,
    message_count: d.mesaj,
    new_emergencies: d.acil_yeni.slice(0, 50).map((e) => ({ title: clip(e.title, 200), severity: ['kritik', 'yuksek', 'orta'].includes(e.severity) ? e.severity : 'orta' })),
    resolved_emergencies: d.acil_cozulen.slice(0, 50).map((e) => clip(e.title, 200)),
    bought: d.alinan.slice(0, 50).map((p) => ({ item: clip(p.item, 200), quantity: p.quantity == null ? null : clip(p.quantity, 60) })),
    low_stock: d.az_stok.slice(0, 50).map((s) => ({ item: clip(s.item, 200), quantity: s.quantity ?? null, unit: clip(s.unit, 40), min_qty: s.min_qty ?? null })),
  };
}

// Günde bir kez (SUPERAPP_DAILY_HOUR, İstanbul saati, varsayılan 21) özeti gönderim kutusuna koyar. O gün zaten konduysa ve Hive o saatten sonra
// yeniden açıldıysa tekrar koymaz.
export function maybeEnqueueDaily(now = new Date()) {
  if (!enabled()) return false;
  const hour = Number(process.env.SUPERAPP_DAILY_HOUR ?? 21);
  const today = istanbulDate(now);
  if (istanbulHour(now) < hour || store.getSetting('superapp_daily_last') === today) return false;
  store.outboxAdd({ path: DAILY, body: buildDailySummary(today) });
  store.setSetting('superapp_daily_last', today);
  return true;
}

// Kritik ve yüksek acil durumlar hemen gider (süper uygulama bunları yetkililere bildirim olarak yollar); orta olanlar sadece akşam özetinde yer alır.
// Mesaj metni ya da "detay" gitmez: sadece başlık, önem, grup adı ve durum. Kapanış da aynı kayıt üzerinden (aynı external_id) gider.
const URGENT = new Set(['kritik', 'yuksek']);
export function enqueueEmergency(groupJid, e) {
  if (!enabled() || !e || !URGENT.has(e.severity)) return false;
  try {
    store.outboxAdd({ path: EMERGENCIES, body: { external_id: `hive-${instanceId()}-e${e.id}`, title: clip(e.title, 200), severity: e.severity, group_label: clip(store.groupName(groupJid) || '', 150), status: e.status === 'cozuldu' ? 'cozuldu' : 'acik' } });
    return true;
  } catch (err) { console.error('[superapp] acil durum kutuya eklenemedi:', err.message); return false; }
}

// Bir acil durumu kapatır (analizden, panelden ya da yetkili komutundan) ve kapanışı süper uygulamaya da bildirir. Üç yer de bunu kullanır.
export function resolveEmergency(id, note) {
  store.resolveEmergency(id, note);
  const row = store.getEmergency(id);
  if (row && URGENT.has(row.severity)) beep('emergency-resolved');
  if (row) enqueueEmergency(row.group_jid, { ...row, status: 'cozuldu' });
}

let running = false;
// Bekleyenleri sırayla gönderir. Ağ hatasında / 5xx'te durur (sonraki turda tekrar); 400/422 ise o kayıt kalıcı reddedilir.
export async function flush(fetchImpl = fetch) {
  if (!enabled() || running) return { sent: 0, failed: 0 };
  running = true;
  let sent = 0, failed = 0;
  try {
    for (const row of store.outboxPending()) {
      const { path: route, body: data } = JSON.parse(row.payload);
      // a suggestion gets a stable id (sending it twice never makes a second one); the daily summary is replaced per date on the superapp
      const body = route === SUGGESTIONS ? { ...data, external_id: `hive-${instanceId()}-${row.id}` } : data;
      let res;
      try {
        res = await fetchImpl(`${url()}${route}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-HIVE-API-KEY': key() },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10_000),
        });
      } catch (e) { store.outboxRetry(row.id, e.message); failed++; break; }
      if (res.ok) { store.outboxDone(row.id, 'gonderildi'); sent++; continue; }
      const text = (await res.text().catch(() => '')).slice(0, 200);
      if (res.status === 400 || res.status === 422) { store.outboxDone(row.id, 'reddedildi', `HTTP ${res.status} ${text}`); failed++; continue; }
      store.outboxRetry(row.id, `HTTP ${res.status} ${text}`); failed++; break; // 401/403 (anahtar yanlış), 429, 5xx: sonra tekrar
    }
    store.outboxPrune(14 * 24 * 3600 * 1000);
  } finally { running = false; }
  return { sent, failed };
}

// Süper uygulamanın envanterini çeker (salt okunur) ve yerel kopyaya yazar. Ulaşılamazsa eski kopya kalır; "ne kadar eski" bilgisi cevaplara yansır.
const ITEMS = '/inventory/hive/items';
export async function pullItems(fetchImpl = fetch) {
  if (!enabled()) return { ok: false, reason: 'kapalı' };
  try {
    const res = await fetchImpl(`${url()}${ITEMS}`, { headers: { 'X-HIVE-API-KEY': key() }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
    const json = await res.json();
    const items = Array.isArray(json) ? json : json.data;
    if (!Array.isArray(items)) return { ok: false, reason: 'beklenmeyen yanıt' };
    store.replaceSuperappItems(items);
    return { ok: true, count: items.length };
  } catch (e) { return { ok: false, reason: e.message }; }
}

const PURCHASES = '/inventory/hive/purchase-list';
export async function pullPurchases(fetchImpl = fetch) {
  if (!enabled()) return { ok: false, reason: 'kapalı' };
  try {
    const res = await fetchImpl(`${url()}${PURCHASES}`, { headers: { 'X-HIVE-API-KEY': key() }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
    const json = await res.json();
    const rows = Array.isArray(json) ? json : json.data;
    if (!Array.isArray(rows)) return { ok: false, reason: 'beklenmeyen yanıt' };
    store.replaceSuperappPurchases(rows);
    return { ok: true, count: rows.length };
  } catch (e) { return { ok: false, reason: e.message }; }
}

export function startSuperapp(everyMs = 30_000) {
  if (!enabled()) { setStatus('superapp', 'off'); console.log('[superapp] SUPERAPP_URL / SUPERAPP_HIVE_KEY yok: süper uygulamaya gönderim kapalı'); return; }
  console.log(`[superapp] öneriler ${url()} adresine gönderilecek`);
  setStatus('superapp', 'ok');
  // Sesli durum: art arda 3 turda hiçbir şey gönderilemezse bir kez "ulaşılamıyor" sesi, tekrar ulaşılınca bir kez "döndü" sesi (her turda değil).
  let streak = 0, down = false;
  const tick = async () => {
    try { maybeEnqueueDaily(); } catch (e) { console.error('[superapp] günlük özet:', e.message); }
    const r = await flush();
    if (r.failed > 0 && r.sent === 0) {
      streak++;
      console.warn('[superapp] gönderilemeyenler var, tekrar denenecek:', JSON.stringify(store.outboxCounts()));
      if (streak >= 3 && !down) { down = true; setStatus('superapp', 'fail'); beep('sync-fail'); }
    } else if (r.sent > 0 || r.failed === 0) {
      streak = 0;
      if (down) { down = false; setStatus('superapp', 'ok'); beep('sync-ok'); }
    }
  };
  const pullMs = Number(process.env.SUPERAPP_ITEMS_MINUTES || 10) * 60_000;
  const pull = async () => {
    const r = await pullItems(); if (r.ok) console.log(`[superapp] envanter alındı: ${r.count} kalem`); else console.warn('[superapp] envanter alınamadı:', r.reason);
    const p = await pullPurchases(); if (p.ok) console.log(`[superapp] alınacaklar listesi alındı: ${p.count} satır`); else console.warn('[superapp] alınacaklar listesi alınamadı:', p.reason);
  };
  setInterval(pull, pullMs); setTimeout(pull, 3000);
  const run = () => tick().catch((e) => console.error('[superapp]', e.message));
  setInterval(run, everyMs);
  setTimeout(run, 5000);
}
