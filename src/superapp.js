// Süper uygulama (Krotom/superapp) stok kontrolüne öneri gönderir.
// Yön: sadece Hive -> süper uygulama (dışarı bağlantı). Süper uygulama bir öneriyi onaylayana kadar stok değişmez.
// Gizlilik: mesaj metni gönderilmez; sadece ayıklanan ürün, miktar, grup adı ve gönderenin adı gider.
// Süper uygulamaya ulaşılamazsa öneri veritabanındaki kutuda bekler ve sonra tekrar denenir.
import crypto from 'node:crypto';
import * as store from './db.js';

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

const STOCK_KIND = { set: 'SET', add: 'ADD', remove: 'REMOVE', out: 'SET' };

// apply() içinden çağrılır: bir analiz sonucundaki stok / alınacak / alındı kayıtlarını gönderim kutusuna koyar. Hata verirse analizi bozmaz.
export function enqueueFromUpdate(groupJid, u) {
  if (!enabled()) return 0;
  const group = store.groupName(groupJid) || '';
  let n = 0;
  const add = (kind, item, quantity, unit, sender) => {
    if (!item) return;
    try {
      const id = store.outboxAdd({ kind, item_text: String(item).slice(0, 200), quantity, unit: unit || '', group_label: group.slice(0, 150), sender_name: (sender || '').slice(0, 150), source_note: '' });
      n++;
    } catch (e) { console.error('[superapp] kutuya eklenemedi:', e.message); }
  };
  for (const s of u.stock_updates || []) {
    const kind = STOCK_KIND[s.change];
    if (!kind) continue;
    add(kind, s.item, s.change === 'out' ? 0 : s.quantity ?? null, s.unit, '');
  }
  for (const p of u.to_buy || []) { const q = parseQuantity(p.quantity); add('TO_BUY', p.item, q.quantity, q.unit, p.person); }
  for (const p of u.bought || []) { const q = parseQuantity(p.quantity); add('BOUGHT', p.item, q.quantity, q.unit, p.person); }
  return n;
}

let running = false;
// Bekleyenleri sırayla gönderir. Ağ hatasında / 5xx'te durur (sonraki turda tekrar); 400/422 ise o kayıt kalıcı reddedilir.
export async function flush(fetchImpl = fetch) {
  if (!enabled() || running) return { sent: 0, failed: 0 };
  running = true;
  let sent = 0, failed = 0;
  try {
    for (const row of store.outboxPending()) {
      const body = { ...JSON.parse(row.payload), external_id: `hive-${instanceId()}-${row.id}` };
      let res;
      try {
        res = await fetchImpl(`${url()}/inventory/hive/suggestions`, {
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

export function startSuperapp(everyMs = 30_000) {
  if (!enabled()) { console.log('[superapp] SUPERAPP_URL / SUPERAPP_HIVE_KEY yok: süper uygulamaya gönderim kapalı'); return; }
  console.log(`[superapp] öneriler ${url()} adresine gönderilecek`);
  const tick = () => flush().then((r) => r.failed && console.warn('[superapp] gönderilemeyenler var, tekrar denenecek:', JSON.stringify(store.outboxCounts()))).catch((e) => console.error('[superapp]', e.message));
  setInterval(tick, everyMs);
  setTimeout(tick, 5000);
}
