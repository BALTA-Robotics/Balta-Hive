// Panel girişi: süper uygulama ile (OpenID Connect, "authorization code" + PKCE; Hive "gizli anahtarlı" bir istemcidir).
// Akış: /sso/start -> süper uygulamada giriş + onay -> /sso/callback -> kod, Hive'ın sunucusunda token'a çevrilir -> userinfo -> Hive oturumu.
// Hiçbir token tarayıcıya gitmez. Şifreyle giriş (kullanıcı adı + şifre) yedek olarak kalır; SSO ayarlı değilse hiçbir şey değişmez.
// Gerekli ortam: SSO_ISSUER (https://admin.baltarobotics.org), SSO_CLIENT_ID, SSO_CLIENT_SECRET, SSO_REDIRECT_URI (süper uygulamada KAYITLI adresle birebir aynı,
// örn. http://192.168.1.210:8080/sso/callback). İsteğe bağlı: SSO_CONTROL_ROLES (varsayılan ADMIN,WORKSHOP_ADMIN,MENTOR) ve SSO_VIEWER_ROLES (varsayılan boş = kimse).
import crypto from 'node:crypto';

const env = (k, d = '') => (process.env[k] ?? d).trim();
export const ssoEnabled = () => Boolean(env('SSO_ISSUER') && env('SSO_CLIENT_ID') && env('SSO_CLIENT_SECRET') && env('SSO_REDIRECT_URI'));
const issuer = () => env('SSO_ISSUER').replace(/\/+$/, '');
const list = (k, d) => new Set(env(k, d).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean));

// süper uygulama rolü -> Hive rolü (null = giriş yok). Hive panelinde WhatsApp verisi olduğu için varsayılan sıkı: sadece yönetim rolleri.
export function mapRole(claims) {
  const role = String(claims?.balta_role || '').toUpperCase();
  if (claims?.balta_superuser === true || role === 'ADMIN') return 'admin';
  if (list('SSO_CONTROL_ROLES', 'ADMIN,WORKSHOP_ADMIN,MENTOR').has(role)) return 'workshop_admin';
  if (list('SSO_VIEWER_ROLES', '').has(role)) return 'izleyici';
  return null;
}

// Bekleyen girişler: state -> { verifier, nonce, exp }. Bellekte, 10 dakika; tarayıcı ayrıca aynı state'i çerezde taşır (başka birinin yönlendirmesini kabul etmeyiz).
const pending = new Map();
const sweep = () => { const t = Date.now(); for (const [k, v] of pending) if (v.exp < t) pending.delete(k); while (pending.size > 50) pending.delete(pending.keys().next().value); };
const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function startLogin() {
  sweep();
  const state = b64u(crypto.randomBytes(24)), nonce = b64u(crypto.randomBytes(16)), verifier = b64u(crypto.randomBytes(48));
  pending.set(state, { verifier, nonce, exp: Date.now() + 10 * 60_000 });
  const q = new URLSearchParams({
    response_type: 'code', client_id: env('SSO_CLIENT_ID'), redirect_uri: env('SSO_REDIRECT_URI'), scope: 'openid profile balta',
    state, nonce, code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
  });
  return { state, url: `${issuer()}/oidc/authorize?${q}` };
}

const jwtPayload = (jwt) => { try { return JSON.parse(Buffer.from(String(jwt).split('.')[1], 'base64url').toString()); } catch { return null; } };

export class SsoError extends Error { constructor(msg, user = true) { super(msg); this.user = user; } }

// Dönüş: { username, name, role } ya da SsoError. cookieState: tarayıcının çerezindeki state.
export async function finishLogin({ code, state, cookieState, error }, fetchImpl = fetch) {
  if (error) throw new SsoError(error === 'access_denied' ? 'Giriş iptal edildi.' : `Süper uygulama girişi reddetti (${error}).`);
  const p = state && pending.get(state);
  if (!p || p.exp < Date.now() || !cookieState || cookieState !== state) throw new SsoError('Giriş oturumu geçersiz ya da süresi dolmuş. Tekrar deneyin.');
  pending.delete(state); // tek kullanımlık
  if (!code) throw new SsoError('Süper uygulamadan kod gelmedi.');
  const body = new URLSearchParams({ grant_type: 'authorization_code', code: String(code), redirect_uri: env('SSO_REDIRECT_URI'), code_verifier: p.verifier });
  const basic = Buffer.from(`${encodeURIComponent(env('SSO_CLIENT_ID'))}:${encodeURIComponent(env('SSO_CLIENT_SECRET'))}`).toString('base64');
  let tokens;
  try {
    const r = await fetchImpl(`${issuer()}/oidc/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${basic}` }, body, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new SsoError(`Süper uygulama kodu kabul etmedi (HTTP ${r.status}).`, false);
    tokens = await r.json();
  } catch (e) { throw e instanceof SsoError ? e : new SsoError(`Süper uygulamaya ulaşılamadı: ${e.message}`, false); }
  // Token doğrudan süper uygulamanın TLS bağlantısından geldi: imza yerine iss / aud / nonce / süre kontrol edilir (OIDC Core 3.1.3.7).
  const idc = jwtPayload(tokens.id_token);
  if (!idc || idc.iss !== issuer() || idc.aud !== env('SSO_CLIENT_ID') || idc.nonce !== p.nonce || (idc.exp || 0) * 1000 < Date.now()) throw new SsoError('Kimlik belgesi doğrulanamadı.', false);
  let info;
  try {
    const r = await fetchImpl(`${issuer()}/oidc/userinfo`, { headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    info = await r.json();
  } catch (e) { throw new SsoError(`Kullanıcı bilgisi alınamadı: ${e.message}`, false); }
  if (String(info.sub) !== String(idc.sub)) throw new SsoError('Kimlik belgesi ile kullanıcı bilgisi uyuşmuyor.', false);
  const role = mapRole(info);
  const username = String(info.preferred_username || info.sub);
  if (!role) throw new SsoError(`${info.name || username}: bu hesabın Hive paneline erişimi yok (rol: ${info.balta_role || '?'}). Yetkili biri SSO_VIEWER_ROLES / SSO_CONTROL_ROLES ayarını değiştirebilir.`);
  return { username, name: String(info.name || username), role };
}
export const _pendingForTest = pending;
