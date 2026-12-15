// Balta - SQLite veritabanı (Node'un yerleşik node:sqlite modülü, derleme gerektirmez)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.BALTA_DATA_DIR || path.resolve('data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'balta.db'));
db.exec(`
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS groups (
  jid TEXT PRIMARY KEY,
  name TEXT,
  selected INTEGER NOT NULL DEFAULT 0,
  allowed INTEGER NOT NULL DEFAULT 0  -- hesap sahibinin izni; 0 ise bu gruptan hiçbir şey kaydedilmez
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- Süper uygulamaya (stok kontrolü) gidecek öneriler: ulaşılamazsa burada bekler, sonra tekrar denenir. Mesaj metni değil, sadece ayıklanan ürün tutulur.
CREATE TABLE IF NOT EXISTS superapp_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'bekliyor',  -- bekliyor | gonderildi | reddedildi
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  sent_at INTEGER
);

-- Süper uygulamanın envanteri (salt okunur kopya): "stokta ne var" sorusu ve rapor buradan okur. Hive'ın kendi (WhatsApp'tan çıkan) stok tablosuna dokunulmaz.
CREATE TABLE IF NOT EXISTS superapp_items (
  id INTEGER PRIMARY KEY,
  sku TEXT,
  name TEXT NOT NULL,
  category TEXT,
  quantity INTEGER NOT NULL,
  threshold INTEGER NOT NULL DEFAULT 0
);

-- Süper uygulamanın alınacaklar listesi (salt okunur kopya). Alınacak / alınan bilgisinin tek kaynağı süper uygulamadır; Hive burada hiçbir şeyi onaylamaz ya da değiştirmez.
CREATE TABLE IF NOT EXISTS superapp_purchases (
  id INTEGER PRIMARY KEY,
  item TEXT NOT NULL,
  amount TEXT,
  status TEXT NOT NULL,            -- OPEN | CLOSED
  requested_by TEXT,
  group_label TEXT,
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  group_jid TEXT NOT NULL,
  sender TEXT,
  text TEXT NOT NULL,
  ts INTEGER NOT NULL,
  processed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_msg_unprocessed ON messages(processed, group_jid);

CREATE TABLE IF NOT EXISTS emergencies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_jid TEXT,
  title TEXT NOT NULL,
  detail TEXT,
  severity TEXT NOT NULL DEFAULT 'orta',
  status TEXT NOT NULL DEFAULT 'acik',
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolve_note TEXT
);

CREATE TABLE IF NOT EXISTS statuses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_jid TEXT,
  subject TEXT NOT NULL,
  state TEXT NOT NULL,
  detail TEXT,
  updated_at INTEGER NOT NULL,
  UNIQUE(group_jid, subject)
);

CREATE TABLE IF NOT EXISTS stock (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item TEXT NOT NULL UNIQUE COLLATE NOCASE,
  quantity REAL,
  unit TEXT,
  note TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_jid TEXT,
  item TEXT NOT NULL,
  quantity TEXT,
  status TEXT NOT NULL DEFAULT 'alinacak',
  person TEXT,
  note TEXT,
  created_at INTEGER NOT NULL,
  done_at INTEGER
);

CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_jid TEXT,
  text TEXT NOT NULL,
  person TEXT,
  status TEXT NOT NULL DEFAULT 'acik',   -- acik | yapildi
  created_at INTEGER NOT NULL,
  done_at INTEGER,
  done_note TEXT
);

CREATE TABLE IF NOT EXISTS log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_jid TEXT,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  ts INTEGER NOT NULL
);
`);
// Eski kurulumlar için: groups.allowed sütunu yoksa ekle
const gcols = db.prepare('PRAGMA table_info(groups)').all().map((c) => c.name);
if (!gcols.includes('allowed')) db.exec('ALTER TABLE groups ADD COLUMN allowed INTEGER NOT NULL DEFAULT 0');
if (!gcols.includes('allowed_at')) db.exec('ALTER TABLE groups ADD COLUMN allowed_at INTEGER');
// Mesajı kimin yazdığı (yetki kontrolü için): WhatsApp kimliği ve varsa telefon numarası kimliği
const mcols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
if (!mcols.includes('sender_jid')) db.exec('ALTER TABLE messages ADD COLUMN sender_jid TEXT');
if (!mcols.includes('sender_alt')) db.exec('ALTER TABLE messages ADD COLUMN sender_alt TEXT');
// Yapılacaklara son tarih: 'YYYY-MM-DD' veya 'YYYY-MM-DDTHH:MM'
const tcols = db.prepare('PRAGMA table_info(todos)').all().map((c) => c.name);
if (!tcols.includes('due')) db.exec('ALTER TABLE todos ADD COLUMN due TEXT');
// Öğrenme: modelin her mesaj için verdiği yanıt ve ekibin onayladığı/düzelttiği örnekler
const scols = db.prepare('PRAGMA table_info(stock)').all().map((c) => c.name);
if (!scols.includes('min_qty')) db.exec('ALTER TABLE stock ADD COLUMN min_qty REAL');
if (!mcols.includes('ai_ctx')) db.exec('ALTER TABLE messages ADD COLUMN ai_ctx TEXT');
if (!mcols.includes('ai_out')) db.exec('ALTER TABLE messages ADD COLUMN ai_out TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS examples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT UNIQUE,
  text TEXT NOT NULL,          -- mesajın kendisi (benzer mesaj aramak için)
  ctx TEXT NOT NULL,           -- modele verilen bağlam (kayıtlar + önceki mesajlar + yeni mesaj)
  output TEXT NOT NULL,        -- doğru yanıt (JSON: { anlam, kayitlar })
  kind TEXT NOT NULL,          -- onay | duzeltme
  author TEXT,
  created_at INTEGER NOT NULL
)`);
db.exec(`
-- Panel kullanıcıları. Rütbeler: admin, workshop_admin (ikisi aynı yetkide), izleyici (sadece görür)
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
-- WhatsApp'ta yönetim komutu verebilecek kişiler (admin / workshop_admin)
CREATE TABLE IF NOT EXISTS wa_admins (
  jid TEXT PRIMARY KEY,
  alt TEXT,
  name TEXT,
  role TEXT NOT NULL,
  added_at INTEGER NOT NULL
);
`);

const now = () => Date.now();

// ---------- Gruplar ----------
export function upsertGroup(jid, name) {
  db.prepare(`INSERT INTO groups (jid, name) VALUES (?, ?)
              ON CONFLICT(jid) DO UPDATE SET name = excluded.name`).run(jid, name || jid);
}
// Yönetici sadece hesap sahibinin izin verdiği grupları görür ve açıp kapatabilir
export const listGroups = () => db.prepare('SELECT * FROM groups WHERE allowed = 1 ORDER BY selected DESC, name').all();
// Hesap sahibi tüm grupları görür (sadece grup adları, mesaj değil)
export const listAllGroups = () => db.prepare('SELECT jid, name, allowed FROM groups ORDER BY allowed DESC, name').all();
export const isSelected = (jid) =>
  !!db.prepare('SELECT 1 FROM groups WHERE jid = ? AND selected = 1 AND allowed = 1').get(jid);
// Mesaj kaydedilebilir mi? Grup izinli + açık olmalı ve mesaj izin verildikten SONRA atılmış olmalı
export function acceptsMessage(jid, ts) {
  const g = db.prepare('SELECT allowed_at FROM groups WHERE jid = ? AND selected = 1 AND allowed = 1').get(jid);
  return !!g && (!g.allowed_at || ts >= g.allowed_at);
}
export const setSelected = (jid, on) =>
  db.prepare('UPDATE groups SET selected = ? WHERE jid = ? AND allowed = 1').run(on ? 1 : 0, jid);
export function setAllowed(jid, on) {
  if (on) {
    db.prepare('UPDATE groups SET allowed = 1, selected = 1, allowed_at = COALESCE(allowed_at, ?) WHERE jid = ?').run(Date.now(), jid);
  } else {
    // İzin geri alınınca o grubun ham mesajları da silinir
    db.prepare('UPDATE groups SET allowed = 0, selected = 0, allowed_at = NULL WHERE jid = ?').run(jid);
    db.prepare('DELETE FROM messages WHERE group_jid = ?').run(jid);
  }
}

// ---------- Ayarlar / hesap sahibi PIN'i ----------
export const getSetting = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null;
export const setSetting = (k, v) =>
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
// WhatsApp oturumu kapanınca: PIN ve tüm izinler sıfırlanır, ham mesajlar silinir
export function resetOwner() {
  db.prepare("DELETE FROM settings WHERE key = 'owner_pin'").run();
  db.prepare('UPDATE groups SET allowed = 0, selected = 0, allowed_at = NULL').run();
  db.prepare('DELETE FROM messages').run();
}
export const groupName = (jid) => db.prepare('SELECT name FROM groups WHERE jid = ?').get(jid)?.name || jid;

// ---------- Mesajlar ----------
export function saveMessage({ id, groupJid, sender, senderJid, senderAlt, text, ts }) {
  return db.prepare(`INSERT OR IGNORE INTO messages (id, group_jid, sender, sender_jid, sender_alt, text, ts) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(id, groupJid, sender, senderJid || null, senderAlt || null, text, ts).changes > 0;
}
export const unprocessedGroups = () =>
  db.prepare('SELECT DISTINCT group_jid FROM messages WHERE processed = 0').all().map((r) => r.group_jid);
export const unprocessedMessages = (groupJid, limit = 200) =>
  db.prepare('SELECT * FROM messages WHERE processed = 0 AND group_jid = ? ORDER BY ts LIMIT ?').all(groupJid, limit);
export function markProcessed(ids) {
  const st = db.prepare('UPDATE messages SET processed = 1 WHERE id = ?');
  for (const id of ids) st.run(id);
}
export const saveAiResult = (id, ctx, out) => db.prepare('UPDATE messages SET ai_ctx = ?, ai_out = ? WHERE id = ?').run(ctx, JSON.stringify(out), id);
export const getMessage = (id) => db.prepare('SELECT m.*, g.name AS group_name FROM messages m LEFT JOIN groups g ON g.jid = m.group_jid WHERE m.id = ?').get(id);
export function saveExample({ messageId, text, ctx, output, kind, author }) {
  db.prepare(`INSERT INTO examples (message_id, text, ctx, output, kind, author, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(message_id) DO UPDATE SET output = excluded.output, kind = excluded.kind, author = excluded.author, created_at = excluded.created_at`)
    .run(messageId, text, ctx, JSON.stringify(output), kind, author || null, now());
}
export const listExamples = () => db.prepare('SELECT * FROM examples ORDER BY created_at DESC').all();
export const deleteExample = (id) => db.prepare('DELETE FROM examples WHERE id = ?').run(id);
export const exampleStats = () => db.prepare("SELECT COUNT(*) n, COALESCE(SUM(kind = 'duzeltme'), 0) duzeltme, COALESCE(SUM(kind = 'onay'), 0) onay FROM examples").get();
// Bir mesajdan önceki son mesajlar (yapay zekâ "bunu", "onu" gibi atıfları anlasın diye)
export const messagesBefore = (groupJid, ts, limit = 6) =>
  db.prepare('SELECT sender, text, ts FROM messages WHERE group_jid = ? AND ts < ? ORDER BY ts DESC LIMIT ?').all(groupJid, ts, limit).reverse();
export const recentMessages = (limit = 100) =>
  db.prepare(`SELECT m.id, m.group_jid, m.sender, m.text, m.ts, m.processed, m.ai_out, e.kind AS ex_kind, g.name AS group_name
              FROM messages m LEFT JOIN groups g ON g.jid = m.group_jid LEFT JOIN examples e ON e.message_id = m.id
              ORDER BY ts DESC LIMIT ?`).all(limit);

// ---------- Kayıtlar ----------
export const openEmergencies = () =>
  db.prepare(`SELECT e.*, g.name AS group_name FROM emergencies e LEFT JOIN groups g ON g.jid = e.group_jid
              WHERE status = 'acik' ORDER BY created_at DESC`).all();
export const closedEmergencies = (limit = 30) =>
  db.prepare(`SELECT e.*, g.name AS group_name FROM emergencies e LEFT JOIN groups g ON g.jid = e.group_jid
              WHERE status != 'acik' ORDER BY resolved_at DESC LIMIT ?`).all(limit);
export function addEmergency(groupJid, { title, detail, severity }) {
  return db.prepare(`INSERT INTO emergencies (group_jid, title, detail, severity, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(groupJid, title, detail, severity, now()).lastInsertRowid;
}
export const getEmergency = (id) => db.prepare('SELECT id, group_jid, title, severity, status FROM emergencies WHERE id = ?').get(id);
export function resolveEmergency(id, note) {
  db.prepare(`UPDATE emergencies SET status = 'cozuldu', resolved_at = ?, resolve_note = ? WHERE id = ? AND status = 'acik'`)
    .run(now(), note || null, id);
}

export const listStatuses = () =>
  db.prepare(`SELECT s.*, g.name AS group_name FROM statuses s LEFT JOIN groups g ON g.jid = s.group_jid
              ORDER BY updated_at DESC`).all();
export function upsertStatus(groupJid, { subject, state, detail }) {
  db.prepare(`INSERT INTO statuses (group_jid, subject, state, detail, updated_at) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(group_jid, subject) DO UPDATE SET state = excluded.state, detail = excluded.detail,
              updated_at = excluded.updated_at`).run(groupJid, subject, state, detail, now());
}
export const deleteStatus = (id) => db.prepare('DELETE FROM statuses WHERE id = ?').run(id);

// STOK: tek kaynak süper uygulama. Aşağıdaki okuma fonksiyonları onun envanterinin yerel kopyasını (superapp_items) eski biçimde döndürür, böylece yapay zekâ komutları
// WhatsApp'taki ifadeyi süper uygulamadaki GERÇEK ürün adlarıyla eşleştirir. Yazan fonksiyonlar bilerek etkisizdir: Hive stok ya da liste değiştirmez, sadece öneri gönderir.
export const listStock = () => listSuperappItems().map((i) => ({ id: i.id, item: i.name, quantity: i.quantity, unit: 'adet', note: null, min_qty: i.threshold > 0 ? i.threshold : null, updated_at: superappItemsAt(), sku: i.sku, category: i.category }));
export const applyStock = () => false;
export const getStock = (item) => listStock().find((x) => x.item.toLocaleLowerCase('tr-TR') === String(item).toLocaleLowerCase('tr-TR'));
export const setStockMin = () => false;
export const lowStockToBuy = () => false; // otomatik alınacak ekleme süper uygulamadaki "auto_buy" anahtarıyla orada yapılır
// Günün özeti (İstanbul saatiyle bugün)
export function daySummary() {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Istanbul' }));
  const start = Date.now() - ((d.getHours() * 60 + d.getMinutes()) * 60 + d.getSeconds()) * 1000;
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());
  const q = (sql, ...a) => db.prepare(sql).all(...a);
  return {
    acil_yeni: q('SELECT id, title, severity FROM emergencies WHERE created_at >= ?', start),
    acil_cozulen: q("SELECT id, title FROM emergencies WHERE resolved_at >= ?", start),
    is_yapilan: q("SELECT id, text FROM todos WHERE status = 'yapildi' AND done_at >= ?", start),
    is_bugun: q("SELECT id, text, due FROM todos WHERE status = 'acik' AND substr(due, 1, 10) = ?", today),
    is_geciken: q("SELECT id, text, due FROM todos WHERE status = 'acik' AND due IS NOT NULL AND substr(due, 1, 10) < ?", today),
    alinan: q("SELECT id, item, amount AS quantity FROM superapp_purchases WHERE status = 'CLOSED' AND closed_at >= ?", start),
    az_stok: q('SELECT id, name AS item, quantity, \'adet\' AS unit, threshold AS min_qty FROM superapp_items WHERE quantity = 0 OR (threshold > 0 AND quantity <= threshold)'),
    mesaj: db.prepare('SELECT COUNT(*) n FROM messages WHERE ts >= ?').get(start).n,
  };
}
export const deleteStock = () => false;

// ALINACAKLAR / ALINANLAR: tek kaynak süper uygulama (yerel kopya: superapp_purchases). Yazan fonksiyonlar etkisizdir; Hive sadece öneri gönderir, onay süper uygulamada verilir.
export const listPurchases = () => db.prepare(`SELECT id, item, amount AS quantity, CASE status WHEN 'OPEN' THEN 'alinacak' ELSE 'alindi' END AS status, requested_by AS person, group_label AS group_name,
    created_at, closed_at AS done_at FROM superapp_purchases ORDER BY CASE status WHEN 'OPEN' THEN 0 ELSE 1 END, COALESCE(closed_at, created_at) DESC LIMIT 200`).all();
export const addToBuy = () => {};
export const markBought = () => {};
export const setPurchaseStatus = () => false;
export const deletePurchase = () => false;
export function replaceSuperappPurchases(rows) {
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM superapp_purchases');
    const ins = db.prepare('INSERT INTO superapp_purchases (id, item, amount, status, requested_by, group_label, created_at, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const r of rows) ins.run(r.id, String(r.item), r.amount ?? '', r.status === 'CLOSED' ? 'CLOSED' : 'OPEN', r.requested_by ?? '', r.group_label ?? '', Date.parse(r.created_at) || Date.now(), r.closed_at ? Date.parse(r.closed_at) || null : null);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  setSetting('superapp_purchases_at', String(Date.now()));
}
export const superappPurchasesAt = () => Number(getSetting('superapp_purchases_at') || 0);
export const outboxRecent = (sinceMs) => db.prepare("SELECT payload, status FROM superapp_outbox WHERE created_at >= ? AND status != 'reddedildi' ORDER BY id DESC LIMIT 300").all(sinceMs);

// ---------- Yapılacaklar ----------
export const listTodos = () =>
  db.prepare(`SELECT t.*, g.name AS group_name FROM todos t LEFT JOIN groups g ON g.jid = t.group_jid
              ORDER BY (t.status = 'yapildi'), CASE WHEN t.status = 'yapildi' THEN -t.done_at END, (t.due IS NULL), t.due, t.created_at LIMIT 200`).all();
export const openTodos = () => db.prepare(`SELECT * FROM todos WHERE status = 'acik' ORDER BY created_at`).all();
export function addTodo(groupJid, { text, person, due }) {
  const t = String(text || '').trim();
  if (!t) return null;
  const dup = db.prepare(`SELECT id, due FROM todos WHERE status = 'acik' AND text = ? COLLATE NOCASE`).get(t);
  if (dup) { if (due && !dup.due) setTodoDue(dup.id, due); return null; }
  return db.prepare(`INSERT INTO todos (group_jid, text, person, created_at, due) VALUES (?, ?, ?, ?, ?)`)
    .run(groupJid || null, t, person || null, now(), due || null).lastInsertRowid;
}
export const setTodoDue = (id, due) => db.prepare('UPDATE todos SET due = ? WHERE id = ?').run(due || null, id);
export const setTodoDone = (id, done, note) => db.prepare(
  `UPDATE todos SET status = ?, done_at = ?, done_note = ? WHERE id = ?`).run(done ? 'yapildi' : 'acik', done ? now() : null, done ? (note || null) : null, id);
export const deleteTodo = (id) => db.prepare('DELETE FROM todos WHERE id = ?').run(id);

export function addLog(groupJid, kind, text) {
  db.prepare('INSERT INTO log (group_jid, kind, text, ts) VALUES (?, ?, ?, ?)').run(groupJid, kind, text, now());
}
export const listLog = (limit = 60) =>
  db.prepare(`SELECT l.*, g.name AS group_name FROM log l LEFT JOIN groups g ON g.jid = l.group_jid
              ORDER BY ts DESC LIMIT ?`).all(limit);

// ---------- Rütbeler ----------
export const ROLES = { admin: 'Admin', workshop_admin: 'Workshop Admin', izleyici: 'İzleyici' };
export const CONTROL_ROLES = ['admin', 'workshop_admin']; // ikisi aynı yetkide

// Panel kullanıcıları (şifre özeti asla dışarı verilmez)
export const listUsers = () => db.prepare('SELECT id, username, role, created_at FROM users ORDER BY username').all();
export const getUser = (username) => db.prepare('SELECT * FROM users WHERE username = ?').get(username);
export const addUser = (username, passHash, role) =>
  db.prepare('INSERT INTO users (username, pass_hash, role, created_at) VALUES (?, ?, ?, ?)').run(username, passHash, role, now());
export const setUserRole = (id, role) => db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
export const setUserPassword = (id, passHash) => db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(passHash, id);
export const deleteUser = (id) => db.prepare('DELETE FROM users WHERE id = ?').run(id);

// WhatsApp yetkilileri
export const listWaAdmins = () => db.prepare('SELECT * FROM wa_admins ORDER BY name').all();
export function setWaAdmin({ jid, alt, name, role }) {
  if (!role) return db.prepare('DELETE FROM wa_admins WHERE jid = ?').run(jid);
  db.prepare(`INSERT INTO wa_admins (jid, alt, name, role, added_at) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(jid) DO UPDATE SET alt = COALESCE(excluded.alt, wa_admins.alt), name = excluded.name, role = excluded.role`)
    .run(jid, alt || null, name || null, role, now());
}
// Bu kişinin WhatsApp rütbesi (yoksa null). Hesap sahibinin kendisi her zaman yetkilidir.
export function waRoleOf(senderJid, senderAlt) {
  if (senderJid === 'owner') return 'admin';
  const ids = [senderJid, senderAlt].filter(Boolean);
  if (!ids.length) return null;
  const q = db.prepare('SELECT role FROM wa_admins WHERE jid = ? OR alt = ?');
  for (const id of ids) { const r = q.get(id, id); if (r) return r.role; }
  return null;
}
// İzinli gruplarda yazmış kişiler (yetkili seçmek için): kimlik + son kullandığı isim
export const knownSenders = () => db.prepare(`
  SELECT sender_jid AS jid, MAX(sender_alt) AS alt, sender AS name, MAX(ts) AS last_ts, COUNT(*) AS n
  FROM messages WHERE sender_jid IS NOT NULL AND sender_jid != 'owner'
  GROUP BY sender_jid ORDER BY last_ts DESC LIMIT 100`).all();

// ---------- Süper uygulamaya gönderim kutusu (src/superapp.js kullanır) ----------
export function replaceSuperappItems(items) {
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM superapp_items');
    const ins = db.prepare('INSERT INTO superapp_items (id, sku, name, category, quantity, threshold) VALUES (?, ?, ?, ?, ?, ?)');
    for (const i of items) ins.run(i.id, i.sku ?? '', String(i.name), i.category_name ?? null, Number(i.quantity) || 0, Number(i.threshold) || 0);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  setSetting('superapp_items_at', String(Date.now()));
}
export const listSuperappItems = () => db.prepare('SELECT * FROM superapp_items ORDER BY name COLLATE NOCASE').all();
export const superappItemsAt = () => Number(getSetting('superapp_items_at') || 0);
export const outboxAdd = (payload) => db.prepare('INSERT INTO superapp_outbox (payload, created_at) VALUES (?, ?)').run(JSON.stringify(payload), now()).lastInsertRowid;
export const outboxPending = (limit = 20) => db.prepare("SELECT * FROM superapp_outbox WHERE status = 'bekliyor' ORDER BY id LIMIT ?").all(limit);
export const outboxDone = (id, status, error) =>
  db.prepare('UPDATE superapp_outbox SET status = ?, attempts = attempts + 1, last_error = ?, sent_at = ? WHERE id = ?').run(status, error || null, status === 'bekliyor' ? null : now(), id);
export const outboxRetry = (id, error) => db.prepare('UPDATE superapp_outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?').run(String(error).slice(0, 300), id);
export const outboxPrune = (olderThanMs) => db.prepare("DELETE FROM superapp_outbox WHERE status != 'bekliyor' AND created_at < ?").run(now() - olderThanMs);
export const outboxCounts = () => Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM superapp_outbox GROUP BY status').all().map((r) => [r.status, r.n]));
