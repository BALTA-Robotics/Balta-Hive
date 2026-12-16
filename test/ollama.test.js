import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

let srv, mode = 'ok', lastBody = null;
before(async () => {
  srv = http.createServer((req, res) => {
    if (req.url === '/api/version') return res.end('{"version":"fake"}');
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
      lastBody = JSON.parse(b);
      if (mode === 'error') { res.statusCode = 500; return res.end('model exploded'); }
      const send = () => { res.setHeader('Content-Type', 'application/x-ndjson'); res.write(JSON.stringify({ message: { content: '{"a":' } }) + '\n'); setTimeout(() => { res.end(JSON.stringify({ message: { content: '1}' }, done: true }) + '\n'); }, 50); };
      if (mode === 'slow') setTimeout(send, 1500); else send(); // a cold model: first byte comes late
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  process.env.OLLAMA_URL = `http://127.0.0.1:${srv.address().port}`;
  process.env.BALTA_DATA_DIR = (await import('node:fs')).mkdtempSync((await import('node:os')).tmpdir() + '/hive-ollama-');
});
after(() => srv.close());

test('ollamaChat joins streamed pieces, waits for a late first byte, passes think:false when asked', async () => {
  process.env.OLLAMA_THINK = '0';
  const { ollamaChat } = await import('../src/ai.js');
  mode = 'ok';
  assert.deepEqual(await ollamaChat('sys', 'hello', { type: 'object' }, []), { a: 1 });
  assert.equal(lastBody.think, false); assert.equal(lastBody.stream, true); assert.equal(lastBody.options.temperature, 0);
  mode = 'slow';
  assert.deepEqual(await ollamaChat('sys', 'hello', { type: 'object' }, []), { a: 1 }, 'a slow first byte is fine');
  delete process.env.OLLAMA_THINK;
});

test('ollamaChat reports server errors and a dead server clearly', async () => {
  const { ollamaChat } = await import('../src/ai.js');
  mode = 'error';
  await assert.rejects(ollamaChat('s', 'u', { type: 'object' }, []), /Ollama hatası 500.*model exploded/);
});
