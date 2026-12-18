import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

// ---- a fake superapp OIDC provider: really checks PKCE, client secret, redirect address and one-time codes
const CLIENT = 'hive-client', SECRET = 's3cret';
let provider, issuer, userClaims, codes = new Map(), authorizeSeen = null;
const b64u = (b) => Buffer.from(b).toString('base64url');
before(async () => {
  provider = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (url.pathname === '/oidc/token' && req.method === 'POST') {
      let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
        const f = new URLSearchParams(body);
        const basic = Buffer.from((req.headers.authorization || '').slice(6), 'base64').toString();
        if (basic !== `${CLIENT}:${SECRET}`) return json(401, { error: 'invalid_client' });
        const c = codes.get(f.get('code')); codes.delete(f.get('code'));
        if (!c || f.get('redirect_uri') !== c.redirect) return json(400, { error: 'invalid_grant' });
        if (b64u(crypto.createHash('sha256').update(f.get('code_verifier') || '').digest()) !== c.challenge) return json(400, { error: 'invalid_grant', error_description: 'PKCE verification failed.' });
        const idc = { iss: issuer, sub: '42', aud: CLIENT, exp: Math.floor(Date.now() / 1000) + 600, nonce: c.nonce };
        json(200, { token_type: 'Bearer', access_token: 'at-42', id_token: `x.${b64u(JSON.stringify(idc))}.y` });
      });
    } else if (url.pathname === '/oidc/userinfo') {
      if (req.headers.authorization !== 'Bearer at-42') return json(401, { error: 'invalid_token' });
      json(200, userClaims);
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => provider.listen(0, '127.0.0.1', r));
  issuer = `http://127.0.0.1:${provider.address().port}`;
});
after(() => provider.close());

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-sso-'));
process.env.BALTA_DATA_DIR = dir;
Object.assign(process.env, { SSO_CLIENT_ID: CLIENT, SSO_CLIENT_SECRET: SECRET, SSO_REDIRECT_URI: 'http://hive.test/sso/callback', PANEL_PASSWORD: 'pw', PORT: '0' });
const setIssuer = () => { process.env.SSO_ISSUER = issuer; };

// what the browser does at the provider: read the authorize URL, hand back a one-time code for the logged-in person
function authorize(url, claims) {
  const q = new URL(url).searchParams;
  assert.equal(q.get('response_type'), 'code'); assert.equal(q.get('code_challenge_method'), 'S256');
  assert.equal(q.get('client_id'), CLIENT); assert.equal(q.get('redirect_uri'), process.env.SSO_REDIRECT_URI);
  assert.ok(q.get('scope').split(' ').includes('openid') && q.get('scope').split(' ').includes('balta'));
  userClaims = claims;
  const code = crypto.randomUUID();
  codes.set(code, { challenge: q.get('code_challenge'), nonce: q.get('nonce'), redirect: q.get('redirect_uri') });
  return { code, state: q.get('state') };
}

test('role mapping: only management roles by default; viewers and extra control roles by config', async () => {
  setIssuer(); const { mapRole } = await import('../src/sso.js');
  assert.equal(mapRole({ balta_role: 'ADMIN' }), 'admin');
  assert.equal(mapRole({ balta_role: 'USER', balta_superuser: true }), 'admin');
  assert.equal(mapRole({ balta_role: 'WORKSHOP_ADMIN' }), 'workshop_admin');
  assert.equal(mapRole({ balta_role: 'MENTOR' }), 'workshop_admin');
  assert.equal(mapRole({ balta_role: 'MEMBER' }), null);
  assert.equal(mapRole({}), null);
  process.env.SSO_VIEWER_ROLES = 'MEMBER,lead_scout'; assert.equal(mapRole({ balta_role: 'MEMBER' }), 'izleyici'); assert.equal(mapRole({ balta_role: 'LEAD_SCOUT' }), 'izleyici');
  process.env.SSO_CONTROL_ROLES = 'ADMIN'; assert.equal(mapRole({ balta_role: 'MENTOR' }), null);
  delete process.env.SSO_VIEWER_ROLES; delete process.env.SSO_CONTROL_ROLES;
});

test('a full sign-in: PKCE, state cookie, one-time code, then the role from the superapp', async () => {
  setIssuer(); const sso = await import('../src/sso.js');
  const { state, url } = sso.startLogin();
  const { code } = authorize(url, { sub: '42', name: 'Ayşe Y', preferred_username: 'ayse', balta_role: 'MENTOR' });
  const u = await sso.finishLogin({ code, state, cookieState: state });
  assert.deepEqual(u, { username: 'ayse', name: 'Ayşe Y', role: 'workshop_admin' });
  await assert.rejects(sso.finishLogin({ code, state, cookieState: state }), /geçersiz/, 'the state is single use');
});

test('refused: wrong browser cookie, unknown state, provider error, bad nonce, unauthorised role', async () => {
  setIssuer(); const sso = await import('../src/sso.js');
  let a = sso.startLogin(); let c = authorize(a.url, { sub: '42', preferred_username: 'x', balta_role: 'ADMIN' });
  await assert.rejects(sso.finishLogin({ code: c.code, state: a.state, cookieState: 'someone-elses' }), /geçersiz/);
  await assert.rejects(sso.finishLogin({ code: 'c', state: 'nope', cookieState: 'nope' }), /geçersiz/);
  await assert.rejects(sso.finishLogin({ error: 'access_denied' }), /iptal/);
  a = sso.startLogin(); c = authorize(a.url, { sub: '42', name: 'Can', preferred_username: 'can', balta_role: 'MEMBER' });
  await assert.rejects(sso.finishLogin({ code: c.code, state: a.state, cookieState: a.state }), /erişimi yok/);
  a = sso.startLogin(); c = authorize(a.url, { sub: '999', preferred_username: 'x', balta_role: 'ADMIN' }); // userinfo says a different person than the ID token
  await assert.rejects(sso.finishLogin({ code: c.code, state: a.state, cookieState: a.state }), /uyuşmuyor/);
  a = sso.startLogin(); c = authorize(a.url, { sub: '42', preferred_username: 'x', balta_role: 'ADMIN' });
  codes.get(c.code).nonce = 'different'; // an ID token minted for another request
  await assert.rejects(sso.finishLogin({ code: c.code, state: a.state, cookieState: a.state }), /doğrulanamadı/);
  a = sso.startLogin(); await assert.rejects(sso.finishLogin({ code: 'unissued', state: a.state, cookieState: a.state }), /kabul etmedi/);
});

test('through the real panel: login button, redirect, callback sets a session, the panel opens; a refused account stays out; password login still works', async () => {
  setIssuer();
  const { startWeb } = await import('../src/web.js');
  const listen = http.Server.prototype.listen; let srv;
  http.Server.prototype.listen = function (...a) { srv = this; return listen.apply(this, a); };
  startWeb({ processPending: async () => {}, live: {} });
  http.Server.prototype.listen = listen;
  await new Promise((r) => (srv.listening ? r() : srv.once('listening', r)));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const cookieOf = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
  try {
    assert.match(await (await fetch(`${base}/giris`)).text(), /Süper uygulama ile giriş/);
    assert.equal((await fetch(`${base}/`, { redirect: 'manual' })).status, 302, 'the panel needs a login');

    const start = await fetch(`${base}/sso/start`, { redirect: 'manual' });
    assert.equal(start.status, 302);
    const { code, state } = authorize(start.headers.get('location'), { sub: '42', name: 'Ayşe Y', preferred_username: 'ayse', balta_role: 'WORKSHOP_ADMIN' });
    const bad = await fetch(`${base}/sso/callback?code=${code}&state=${state}`, { redirect: 'manual' }); // no cookie = not the browser that started it
    assert.equal(bad.status, 403);
    const start2 = await fetch(`${base}/sso/start`, { redirect: 'manual' });
    const c2 = authorize(start2.headers.get('location'), { sub: '42', name: 'Ayşe Y', preferred_username: 'ayse', balta_role: 'WORKSHOP_ADMIN' });
    const cb = await fetch(`${base}/sso/callback?code=${c2.code}&state=${c2.state}`, { redirect: 'manual', headers: { cookie: cookieOf(start2) } });
    assert.equal(cb.status, 303);
    const session = cookieOf(cb);
    assert.match(session, /balta_oturum=/);
    // the callback is the end of a redirect chain that started on the superapp: a Strict cookie is not sent on the next hop (/) and the browser lands back on the login page
    const setCookie = (cb.headers.getSetCookie?.() || []).join('\n');
    assert.match(setCookie, /balta_oturum=[^;]+;[^\n]*SameSite=Lax/);
    assert.ok(!/balta_oturum=[^;]+;[^\n]*SameSite=Strict/.test(setCookie));
    const me = await (await fetch(`${base}/api/state`, { headers: { cookie: session } })).json();
    assert.deepEqual(me.me, { name: 'Ayşe Y', role: 'workshop_admin', main: false });
    assert.equal((await fetch(`${base}/api/report/print`, { method: 'POST', headers: { cookie: session, 'Content-Type': 'application/json' }, body: '{}' })).status, 500, 'control role passes the permission gate (no printer set here)');

    const start3 = await fetch(`${base}/sso/start`, { redirect: 'manual' });
    const c3 = authorize(start3.headers.get('location'), { sub: '42', name: 'Can', preferred_username: 'can', balta_role: 'MEMBER' });
    const refused = await fetch(`${base}/sso/callback?code=${c3.code}&state=${c3.state}`, { redirect: 'manual', headers: { cookie: cookieOf(start3) } });
    assert.equal(refused.status, 403); assert.match(await refused.text(), /erişimi yok/); assert.ok(!/balta_oturum=[^;]/.test((refused.headers.getSetCookie?.() || []).join(';')));

    const pw = await fetch(`${base}/giris`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'u=balta&p=pw' });
    assert.equal(pw.status, 303, 'the password login is untouched');
  } finally { srv.close(); }
});
