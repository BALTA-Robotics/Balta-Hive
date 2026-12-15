// Balta - ana giriş noktası
import 'dotenv/config';
import * as store from './db.js';
import { maybePrintDaily } from './print.js';
import { analyze, apply, warmUp, PROVIDER, BATCH_LIMIT } from './ai.js';
import { startWhatsApp } from './whatsapp.js';
import { startWeb } from './web.js';
import { startSuperapp } from './superapp.js';

const BATCH_SECONDS = Number(process.env.BATCH_SECONDS || 60); // yedek kontrol; asıl işleme mesaj gelince anında
const AI_DELAY = Number(process.env.AI_DELAY_MS || 3000);
const URGENT = /(?<!\p{L})(acil|imdat|yang[ıi]n|kaza|yaral[ıi]|ambulans|sos\b|ka[çc]a[kğg]|patlama|bayg[ıi]n)/iu;

let running = false;
let again = false;      // işlem sürerken yeni mesaj geldiyse, bitince bir tur daha
let soonTimer = null;
export const live = { lastRun: null, lastCount: 0 };

// Bekleyen mesajları grup grup AI'ya gönderir
export async function processPending() {
  if (running) { again = true; return; }
  running = true;
  again = false;
  try {
    for (const groupJid of store.unprocessedGroups()) {
      // Mesajlar parça parça işlenir (yerel model için her seferde en fazla BATCH_LIMIT mesaj)
      for (let round = 0; round < 20; round++) {
        const msgs = store.unprocessedMessages(groupJid, BATCH_LIMIT);
        if (!msgs.length) break;
        try {
          const t0 = Date.now();
          const result = await analyze(groupJid, msgs);
          const done = apply(groupJid, result);
          store.markProcessed(msgs.map((m) => m.id));
          console.log(`[AI] ${store.groupName(groupJid)}: ${msgs.length} mesaj işlendi, ${done.length} kayıt (${Math.round((Date.now() - t0) / 1000)} sn).`);
        } catch (e) {
          console.error(`[AI] ${store.groupName(groupJid)} işlenemedi:`, e.message);
          store.addLog(groupJid, 'hata', `AI hatası: ${e.message}`);
          break; // bir sonraki turda tekrar denenir
        }
      }
    }
  } finally {
    running = false;
    live.lastRun = Date.now();
    if (again) setTimeout(processPending, 500);
  }
}

// Her mesaj geldiği anda işlenir. Art arda gelen mesajlar için 3 sn beklenir (acil kelimede 1 sn)
// ki "1 tane vida aldık" + "stoğa eklensin" gibi peş peşe yazılanlar sırayla birlikte işlensin.
function onMessage(m) {
  const wait = URGENT.test(m.text.toLocaleLowerCase('tr-TR')) ? 1000 : AI_DELAY;
  clearTimeout(soonTimer);
  soonTimer = setTimeout(processPending, wait);
}

if (PROVIDER === 'claude' && !process.env.ANTHROPIC_API_KEY) {
  console.warn('[UYARI] AI_PROVIDER=claude ama ANTHROPIC_API_KEY tanımlı değil — AI analizi çalışmaz.');
}
console.log(`[AI] Sağlayıcı: ${PROVIDER === 'claude' ? 'Claude API (ücretli)' : `yerel model, ücretsiz (${process.env.OLLAMA_MODEL || 'qwen2.5:3b'})`}`);

startWeb({ processPending, live });
await startWhatsApp({ onMessage, onCatchUp: () => setTimeout(processPending, 2000) });
setInterval(processPending, BATCH_SECONDS * 1000);
startSuperapp();
warmUp();
setInterval(() => { try { maybePrintDaily(); } catch (e) { console.error('[yazıcı]', e.message); } }, 60_000);
console.log('[Balta] Çalışıyor. Mesajlar geldiği anda otomatik işlenir.');
