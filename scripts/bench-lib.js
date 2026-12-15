// Model karşılaştırması için: test mesajları ve puanlama (modelden bağımsız, ayrı test edilir).
import { sameItem } from '../src/ai.js';

const lcTr = (s) => String(s || '').toLocaleLowerCase('tr-TR');
export function parseQty(q) {
  const m = lcTr(q).match(/(\d+(?:[.,]\d+)?)\s*([\p{L}]+)?/u);
  return m ? { n: Number(m[1].replace(',', '.')), unit: m[2] || null } : { n: null, unit: null };
}

// Her durum: mesaj + (varsa) süper uygulamadaki açık alınacaklar + beklenen sonuç.
//  to_buy / bought: tam olarak bu satırlar (ürün, miktar, birim); stock: beklenen stok satırları; emergency / todo: var mı; quiet: hiçbir şey çıkmamalı.
export const CASES = [
  { text: '25 adet m5 fiberli alınacak', to_buy: [{ item: 'm5 fiberli', n: 25, unit: 'adet' }] },
  { text: 'beş tane m6 alyan alınacak', to_buy: [{ item: 'm6 alyan', n: 5, unit: 'adet' }] },
  { text: '3 torba çimento lazım', to_buy: [{ item: 'çimento', n: 3, unit: 'torba' }] },
  { text: 'iki top kablo alınacak', to_buy: [{ item: 'kablo', n: 2, unit: 'top' }] },
  { text: 'matkap ucu 8 mm 10 adet alınacak', to_buy: [{ item: 'matkap ucu 8 mm', n: 10, unit: 'adet' }] },
  { text: 'M6 vida eksik, alınması lazım', to_buy: [{ item: 'm6 vida' }] },
  { text: 'beş tane m6 alyan alındı', open: [{ id: 1, item: 'M6 alyan', amount: '5 adet' }], bought: [{ item: 'm6 alyan', n: 5 }] },
  { text: '25 adet m5 fiberli alındı', open: [{ id: 2, item: 'M5 fiber', amount: '10 adet' }, { id: 3, item: 'M5 fiberli', amount: '25 adet' }], bought: [{ item: 'm5 fiberli', n: 25 }] },
  { text: 'çimentoyu aldım, 20 torba', open: [{ id: 4, item: 'Çimento', amount: '20 torba' }], bought: [{ item: 'çimento', n: 20, unit: 'torba' }] },
  { text: 'pil kalmadı', stock: [{ item: 'pil', change: 'out' }] },
  { text: 'lehim teli bitti', stock: [{ item: 'lehim teli', change: 'out' }] },
  { text: 'eldiven 12 tane kaldı', stock: [{ item: 'eldiven', change: 'set', n: 12 }] },
  { text: 'bugün 4 kutu vida kullandık', stock: [{ item: 'vida', change: 'remove', n: 4 }] },
  { text: 'depoda su kaçağı var, acil gelin', emergency: true },
  { text: 'atölyede yangın çıktı!', emergency: true },
  { text: 'yangın gibi bir atmosfer vardı dün maçta', quiet: true },
  { text: 'yarın sabah 10da toplantı var unutmayın', todo: true },
  { text: 'günaydın herkese', quiet: true },
  { text: 'tamam, görüşürüz', quiet: true },
];

const key = (r) => lcTr(r.item);
// Dönüş: { ok, why[] }
export function score(c, u) {
  const why = [];
  const list = (name, want, got, check) => {
    want = want || [];
    if (got.length !== want.length) why.push(`${name}: ${want.length} bekleniyordu, ${got.length} geldi (${got.map((g) => g.item).join(', ') || '-'})`);
    for (const w of want) {
      const g = got.find((x) => sameItem(x.item, w.item));
      if (!g) { why.push(`${name}: "${w.item}" yok (gelenler: ${got.map((x) => x.item).join(', ') || '-'})`); continue; }
      if (key(g) !== key(w) && !sameItem(g.item, w.item)) why.push(`${name}: ürün adı "${g.item}"`);
      if (w.n != null || w.unit) {
        const q = parseQty(g.quantity);
        if (w.n != null && q.n !== w.n) why.push(`${name} "${w.item}": miktar ${g.quantity ?? 'yok'} (beklenen ${w.n})`);
        if (w.unit && q.unit !== w.unit) why.push(`${name} "${w.item}": birim "${q.unit ?? 'yok'}" (beklenen ${w.unit})`);
      }
    }
  };
  list('alınacak', c.to_buy, u.to_buy || []);
  list('alındı', c.bought, u.bought || []);
  // "alındı" mesajı stoğa da eklenir (tasarım gereği); başka durumlarda stok satırları tam eşleşmeli
  if (!c.bought) {
    const got = u.stock_updates || [];
    const want = c.stock || [];
    if (got.length !== want.length) why.push(`stok: ${want.length} bekleniyordu, ${got.length} geldi (${got.map((g) => `${g.item}/${g.change}`).join(', ') || '-'})`);
    for (const w of want) {
      const g = got.find((x) => sameItem(x.item, w.item));
      if (!g) { why.push(`stok: "${w.item}" yok`); continue; }
      if (g.change !== w.change) why.push(`stok "${w.item}": işlem ${g.change} (beklenen ${w.change})`);
      if (w.n != null && Number(g.quantity) !== w.n) why.push(`stok "${w.item}": miktar ${g.quantity ?? 'yok'} (beklenen ${w.n})`);
    }
  }
  const emerg = (u.emergencies_new || []).length > 0;
  if (emerg !== !!c.emergency) why.push(emerg ? 'acil durum diye işaretledi (olmamalıydı)' : 'acil durumu kaçırdı');
  const todo = (u.todos_new || []).length > 0;
  if (todo !== !!c.todo) why.push(todo ? 'yapılacak iş çıkardı (olmamalıydı)' : 'yapılacak işi kaçırdı');
  return { ok: why.length === 0, why };
}
