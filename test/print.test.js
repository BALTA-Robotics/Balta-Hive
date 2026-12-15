import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
process.env.BALTA_DATA_DIR = fs.mkdtempSync(os.tmpdir() + '/hive-print-');
const { ippPrintJob, parseIppResponse, renderReport } = await import('../src/print.js');

test('IPP Print-Job request is well formed and carries the PDF after the end tag', () => {
  const pdf = Buffer.from('%PDF-1.4 test');
  const b = ippPrintJob(pdf, { uri: 'ipp://10.0.0.5/ipp/print', copies: 2 });
  assert.equal(b.readUInt16BE(0), 0x0200); assert.equal(b.readUInt16BE(2), 0x0002);
  const end = b.indexOf(Buffer.from([0x03, 0x25, 0x50, 0x44, 0x46])); // end-of-attributes then "%PDF"
  assert.ok(end > 0 && b.subarray(end + 1).equals(pdf));
  assert.ok(b.includes('application/pdf') && b.includes('printer-uri') && b.includes('ipp://10.0.0.5/ipp/print'));
});
test('copies are clamped and validate uses its own operation', () => {
  assert.equal(ippPrintJob(Buffer.alloc(0), { uri: 'ipp://x', op: 0x0004 }).readUInt16BE(2), 0x0004);
  const b = ippPrintJob(Buffer.alloc(0), { uri: 'ipp://x', copies: 99 });
  const i = b.indexOf('copies'); assert.equal(b.readUInt32BE(i + 6 + 2), 5);
  assert.ok(!ippPrintJob(Buffer.alloc(0), { uri: 'ipp://x', copies: 1 }).includes('copies'));
});
test('response parsing: success with job-id, and a refusal', () => {
  const name = (n) => Buffer.concat([Buffer.from([0, n.length]), Buffer.from(n)]);
  const ok = Buffer.concat([Buffer.from([2, 0, 0, 0, 0, 0, 0, 1, 0x02]), Buffer.from([0x21]), name('job-id'), Buffer.from([0, 4, 0, 0, 0, 42]), Buffer.from([0x03])]);
  assert.deepEqual(parseIppResponse(ok), { status: 0, ok: true, jobId: 42, message: '' });
  const bad = Buffer.concat([Buffer.from([2, 0, 0x04, 0x0a, 0, 0, 0, 1, 0x01]), Buffer.from([0x41]), name('status-message'), Buffer.from([0, 3]), Buffer.from('bad'), Buffer.from([0x03])]);
  const r = parseIppResponse(bad); assert.equal(r.ok, false); assert.equal(r.message, 'bad');
});
test('the report renders to a PDF', async () => {
  const pdf = await renderReport();
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-'); assert.ok(pdf.length > 1500);
});

test('the report converts to PCL XL when Ghostscript exists (and the job says so)', async (t) => {
  const { toPclXl, jobBody } = await import('../src/print.js');
  let pxl; try { pxl = await toPclXl(await renderReport()); } catch { return t.skip('no ghostscript'); }
  assert.ok(pxl.subarray(0, 40).toString('latin1').includes('PCL XL') || pxl.length > 1000);
  assert.equal((await jobBody(await renderReport())).format, 'application/vnd.hp-PCLXL');
  assert.ok(ippPrintJob(pxl, { uri: 'ipp://x', format: 'application/vnd.hp-PCLXL' }).includes('vnd.hp-PCLXL'));
});

test('ippPost sends chunked (the printer aborts Content-Length jobs) and parses the reply', async () => {
  const http = await import('node:http');
  let seen;
  const srv = http.createServer((req, res) => { seen = req.headers; req.resume(); req.on('end', () => { res.setHeader('Content-Type', 'application/ipp'); res.end(Buffer.from([2, 0, 0, 0, 0, 0, 0, 1, 3])); }); }).listen(0);
  const { ippPost } = await import('../src/print.js');
  const r = await ippPost(`ipp://127.0.0.1:${srv.address().port}/ipp/print`, Buffer.from('x'));
  srv.close();
  assert.equal(seen['transfer-encoding'], 'chunked'); assert.equal(seen['content-length'], undefined); assert.equal(r.ok, true);
});
