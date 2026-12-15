// node src/report-cli.js --check   (yazıcı kuru deneme, kağıt basmaz)
// node src/report-cli.js --pdf rapor.pdf   (dosyaya yaz, yazdırma)   |   node src/report-cli.js --print [--copies 2]
import fs from 'node:fs';
import { renderReport, printReport, checkPrinter } from './print.js';
const a = process.argv.slice(2);
if (a.includes('--check')) { const r = await checkPrinter(); console.log(r.ok ? 'yazıcı işi kabul eder (kağıt basılmadı)' : `yazıcı reddetti: 0x${r.status.toString(16)} ${r.message}`); }
else if (a.includes('--print')) { const c = Number(a[a.indexOf('--copies') + 1]) || 1; console.log(await printReport({ copies: c, user: 'komut', force: true })); }
else { const f = a[a.indexOf('--pdf') + 1] || 'rapor.pdf'; fs.writeFileSync(f, await renderReport()); console.log('yazıldı:', f); }
process.exit(0);
