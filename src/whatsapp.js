// Balta - WhatsApp bağlantısı (Baileys: tarayıcı gerektirmez, Raspberry Pi için hafif)
// Balta'ya ait AYRI bir numara "bağlı cihaz" olarak eklenir; kimsenin kişisel WhatsApp'ı kullanılmaz.
import makeWASocket, {
  useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers,
  isJidGroup, normalizeMessageContent, areJidsSameUser, proto,
} from 'baileys';
import fs from 'node:fs';
import pino from 'pino';
import path from 'node:path';
import QRCode from 'qrcode';
import { waState } from './beep.js';
import * as store from './db.js';

const AUTH_DIR = path.join(process.env.BALTA_DATA_DIR || path.resolve('data'), 'wa-auth');
const logger = pino({ level: process.env.WA_LOG_LEVEL || 'warn' });

const SAFE_HISTORY_TYPES = [
  proto.HistorySync.HistorySyncType.PUSH_NAME,
  proto.HistorySync.HistorySyncType.NON_BLOCKING_DATA,
];

// Soket seviyesinde hangi sohbetlerin işlenebileceği
export function isAllowedJidForSocket(jid, creds) {
  if (!jid) return false;
  if (jid === 's.whatsapp.net') return true;         // WhatsApp sunucusu (bağlantı yönetimi)
  if (isJidGroup(jid)) return true;                   // gruplar (izinsiz gruplar aşağıda ayrıca atılır)
  const me = creds?.me;                               // hesabın kendi cihazları (sistem/anahtar mesajları)
  if (me && ((me.id && areJidsSameUser(jid, me.id)) || (me.lid && areJidsSameUser(jid, me.lid)))) return true;
  return false;                                       // diğer her şey: özel sohbet, durum, kanal -> REDDET
}

export const wa = { status: 'baslatiliyor', qr: null, pairingCode: null, me: null, sock: null };

function extractText(message) {
  const m = normalizeMessageContent(message);
  if (!m) return null;
  return m.conversation
    || m.extendedTextMessage?.text
    || m.imageMessage?.caption
    || m.videoMessage?.caption
    || m.documentMessage?.caption
    || (m.locationMessage ? `[Konum: ${m.locationMessage.degreesLatitude}, ${m.locationMessage.degreesLongitude}]` : null)
    || null;
}

export async function refreshGroups() {
  if (!wa.sock || wa.status !== 'bagli') return;
  const groups = await wa.sock.groupFetchAllParticipating();
  for (const g of Object.values(groups)) store.upsertGroup(g.id, g.subject);
}

// Bağlıyken her dakika "son görülme" zamanını kaydet (kapalı kalınan süreyi hesaplamak için)
setInterval(() => { if (wa.status === 'bagli') store.setSetting('last_seen', String(Date.now())); }, 15_000).unref();

export async function startWhatsApp({ onMessage, onCatchUp }) {
  // En son ne zaman bağlıydık (kapalı/bağlantısız kalınan süreyi hesaplamak için)
  const lastSeenAtStart = Number(store.getSetting('last_seen')) || 0;
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

  const sock = makeWASocket({
    version,
    auth: state,
    logger,
    browser: Browsers.ubuntu('Balta'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    // GİZLİLİK 1: Grup olmayan her sohbet (özel sohbetler, durumlar, kanallar, yayın listeleri)
    // kütüphane seviyesinde reddedilir: şifresi bile çözülmez, uygulamaya hiç ulaşmaz.
    // Tek istisna hesabın kendi telefonundan gelen sistem mesajlarıdır (oturumun çalışması için gerekli).
    shouldIgnoreJid: (jid) => !isAllowedJidForSocket(jid, state.creds),
    // GİZLİLİK 2: Geçmiş sohbetler indirilmez. Sadece kişi adları ve oturum için gereken
    // eşleme bilgileri alınır; bunlarda mesaj içeriği yoktur.
    shouldSyncHistoryMessage: ({ syncType }) => SAFE_HISTORY_TYPES.includes(syncType),
    getMessage: async () => undefined,
  });
  wa.sock = sock;
  sock.ev.on('creds.update', saveCreds);

  // QR yerine 8 haneli eşleştirme kodu isteniyorsa (WA_PAIR_PHONE=905xxxxxxxxx)
  const pairPhone = process.env.WA_PAIR_PHONE?.replace(/\D/g, '');
  let pairingRequested = false;

  sock.ev.on('connection.update', async (u) => {
    const { connection, lastDisconnect, qr } = u;
    if (qr) {
      wa.status = 'qr_bekleniyor';
      waState('qr');
      if (pairPhone && !sock.authState.creds.registered && !pairingRequested) {
        pairingRequested = true;
        try {
          wa.pairingCode = await sock.requestPairingCode(pairPhone);
          console.log(`[WA] Eşleştirme kodu: ${wa.pairingCode} (WhatsApp > Bağlı cihazlar > Telefon numarasıyla bağla)`);
        } catch (e) { console.error('[WA] Eşleştirme kodu alınamadı:', e.message); }
      }
      wa.qr = await QRCode.toDataURL(qr);
      console.log('[WA] QR kodu hazır — web panelinden okutun.');
    }
    if (connection === 'open') {
      wa.status = 'bagli'; wa.qr = null; wa.pairingCode = null;
      waState('linked');
      wa.me = sock.user?.id;
      store.setSetting('last_seen', String(Date.now()));
      console.log('[WA] Bağlandı:', wa.me);
      refreshGroups().catch((e) => console.error('[WA] Grup listesi alınamadı:', e.message));
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        // Hesap sahibi telefonundan Balta'yı kaldırdı: tüm izinler, PIN ve ham mesajlar silinir.
        wa.status = 'cikis_yapildi';
        waState('logout');
        store.resetOwner();
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        console.error('[WA] Oturum hesap sahibi tarafından kapatıldı. İzinler sıfırlandı; yeni QR hazırlanıyor.');
        setTimeout(() => startWhatsApp({ onMessage, onCatchUp }).catch(console.error), 3000);
        return;
      }
      wa.status = 'yeniden_baglaniyor';
      waState('lost');
      console.warn('[WA] Bağlantı koptu, yeniden bağlanılıyor... kod:', code);
      setTimeout(() => startWhatsApp({ onMessage, onCatchUp }).catch(console.error), 3000);
    }
  });

  sock.ev.on('groups.upsert', (gs) => gs.forEach((g) => store.upsertGroup(g.id, g.subject)));
  sock.ev.on('groups.update', (gs) => gs.forEach((g) => g.subject && store.upsertGroup(g.id, g.subject)));

  // 'notify' = canlı gelen mesaj, 'append' = Balta kapalı/bağlantısızken gelip WhatsApp sunucusunda
  // bekletilen ve yeniden bağlanınca teslim edilen mesaj. İkisi de kaydedilir.
  const bareJid = (j) => (j ? j.replace(/:\d+(?=@)/, '') : null);
  let caughtUp = 0;
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;
    for (const msg of messages) {
      const jid = msg.key.remoteJid;
      if (!jid || !isJidGroup(jid)) continue;   // GİZLİLİK 3: grup değilse asla işleme (ikinci kilit)
      const text = extractText(msg.message);
      if (!text) continue;
      const tsSec = Number(msg.messageTimestamp) || Math.floor(Date.now() / 1000);
      // Hesap sahibi izin vermemişse, grup kapalıysa veya mesaj izinden ÖNCE atılmışsa at
      if (!store.acceptsMessage(jid, tsSec * 1000)) continue;
      const record = {
        id: `${jid}:${msg.key.id}`,
        groupJid: jid,
        sender: msg.pushName || (msg.key.fromMe ? 'Hesap sahibi' : (msg.key.participant || '').split('@')[0] || 'bilinmiyor'),
        // Yetki kontrolü için kimlik (cihaz eki ":12" atılır). Hesap sahibinin kendi mesajı 'owner'.
        senderJid: msg.key.fromMe ? 'owner' : bareJid(msg.key.participant),
        senderAlt: msg.key.fromMe ? null : bareJid(msg.key.participantAlt),
        text,
        ts: tsSec * 1000,
      };
      if (!store.saveMessage(record)) continue; // zaten kayıtlı
      if (type === 'append') caughtUp++;
      onMessage?.(record);
    }
  });

  // Bekleyen (kaçırılmış) mesajların hepsi teslim edildiğinde haber ver
  sock.ev.on('connection.update', ({ receivedPendingNotifications }) => {
    if (!receivedPendingNotifications) return;
    const last = lastSeenAtStart;
    const gap = last ? Math.round((Date.now() - last) / 60000) : 0;
    const txt = `Yeniden bağlandı${gap >= 2 ? ` (yaklaşık ${gap >= 120 ? Math.round(gap / 60) + ' saat' : gap + ' dakika'} kapalıydı)` : ''}: kaçırılan ${caughtUp} mesaj yakalandı.`;
    console.log('[WA]', txt);
    if (caughtUp) store.addLog(null, 'yakalama', txt);
    caughtUp = 0;
    onCatchUp?.();
  });

  return sock;
}
