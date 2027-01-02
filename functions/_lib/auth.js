export const COOKIE_NAME = 'aphi_studio_session';
export const DEFAULT_ADMIN_USER = 'alfin';
export const SESSION_SHORT_SEC = 60 * 60 * 12; // 12 hours
export const SESSION_LONG_SEC = 60 * 60 * 24 * 30; // 30 days

const PBKDF2_ITERS = 100000;

export function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(str) {
  const padded = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const bin = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Bytes(text) {
  const data = new TextEncoder().encode(String(text || ''));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

export async function timingSafeEqualStr(a, b) {
  const [ha, hb] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

export async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMat = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password)),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERS, hash: 'SHA-256' },
    keyMat,
    256
  );
  return `pbkdf2$${PBKDF2_ITERS}$${toBase64Url(salt)}$${toBase64Url(new Uint8Array(derived))}`;
}

export async function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iters = parseInt(parts[1], 10);
  if (!Number.isFinite(iters) || iters < 10000 || iters > 200000) return false;
  const salt = fromBase64Url(parts[2]);
  const expectedB64 = parts[3];

  const keyMat = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password)),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: iters, hash: 'SHA-256' },
    keyMat,
    256
  );
  const actualB64 = toBase64Url(new Uint8Array(derived));
  return timingSafeEqualStr(actualB64, expectedB64);
}

export function getSigningSecret(env) {
  if (env.STUDIO_AUTH_SECRET && String(env.STUDIO_AUTH_SECRET).trim()) {
    return String(env.STUDIO_AUTH_SECRET).trim();
  }
  if (env.STUDIO_AUTH_PASS && String(env.STUDIO_AUTH_PASS).trim()) {
    return `aphi-studio-hmac-v2::${String(env.STUDIO_AUTH_PASS)}`;
  }
  return null;
}

export async function computePasswordVersion(passwordHash) {
  const bytes = await sha256Bytes(`pwv::${String(passwordHash || '')}`);
  return toBase64Url(bytes).slice(0, 16);
}

export function isSameOriginRequest(request) {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return false;
  const secFetchSite = (request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') return false;
  return true;
}

const RATE_LIMIT_WINDOW_SEC = 10 * 60; // 10 minutes
const RATE_LIMIT_MAX_FAILS = 8;

export function getClientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    'unknown'
  ).slice(0, 64);
}

export async function isRateLimited(request, env) {
  if (!env.DB) return false;
  const ip = getClientIp(request);
  const cutoff = Math.floor(Date.now() / 1000) - RATE_LIMIT_WINDOW_SEC;
  try {
    const row = await env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM auth_attempts WHERE ip = ? AND attempted_at >= ?'
    ).bind(ip, cutoff).first();
    return (row?.cnt || 0) >= RATE_LIMIT_MAX_FAILS;
  } catch {
    return false;
  }
}

export async function recordFailedAuthAttempt(request, env) {
  if (!env.DB) return;
  const ip = getClientIp(request);
  const nowSec = Math.floor(Date.now() / 1000);
  const pruneCutoff = nowSec - RATE_LIMIT_WINDOW_SEC * 2;
  try {
    await env.DB.prepare('DELETE FROM auth_attempts WHERE attempted_at < ?').bind(pruneCutoff).run();
    await env.DB.prepare('INSERT INTO auth_attempts (ip, attempted_at) VALUES (?, ?)').bind(ip, nowSec).run();
  } catch {
    // Ignore if table not yet migrated in custom test harness
  }
}

export async function clearFailedAuthAttempts(request, env) {
  if (!env.DB) return;
  const ip = getClientIp(request);
  try {
    await env.DB.prepare('DELETE FROM auth_attempts WHERE ip = ?').bind(ip).run();
  } catch {}
}

async function hmacSign(secret, payload) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return toBase64Url(new Uint8Array(sig));
}

export async function createSessionToken({ uid, role, impUid = null, pwVer = '', ttlSec = SESSION_LONG_SEC }, env) {
  const secret = getSigningSecret(env);
  if (!secret) throw new Error('Signing secret not configured');
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const payloadObj = { uid, role, impUid: impUid || null, pwVer: pwVer || '', exp };
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payloadObj)));
  const sig = await hmacSign(secret, payloadB64);
  return `${payloadB64}.${sig}`;
}

export async function parseSessionToken(token, env) {
  const secret = getSigningSecret(env);
  if (!secret || !token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = await hmacSign(secret, payloadB64);
  const valid = await timingSafeEqualStr(sig, expectedSig);
  if (!valid) return null;

  try {
    const json = new TextDecoder().decode(fromBase64Url(payloadB64));
    const parsed = JSON.parse(json);
    if (!parsed?.uid || !Number.isFinite(parsed.exp)) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader) {
  const map = {};
  if (!cookieHeader) return map;
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map[k] = v;
  });
  return map;
}

export function buildCookieHeader(value, maxAgeSec, isHttps) {
  const parts = [
    `${COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
      ...extraHeaders
    }
  });
}

export function generateRandomId(prefix = 'usr') {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export function generateInviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let part1 = '';
  let part2 = '';
  for (let i = 0; i < 4; i++) part1 += alphabet[bytes[i] % alphabet.length];
  for (let i = 4; i < 8; i++) part2 += alphabet[bytes[i] % alphabet.length];
  return `APHI-${part1}-${part2}`;
}

export async function getAuthContext(request, env) {
  if (!env.DB) return null;
  const cookies = parseCookies(request.headers.get('Cookie') || '');
  const session = await parseSessionToken(cookies[COOKIE_NAME], env);
  if (!session) return null;

  const user = await env.DB.prepare(
    'SELECT id, username, display_name, password_hash, role, status FROM users WHERE id = ?'
  ).bind(session.uid).first();

  if (!user || user.status !== 'active') return null;

  // Instant session invalidation whenever a user's password changes or is reset
  const expectedPwVer = await computePasswordVersion(user.password_hash);
  if (!session.pwVer || !(await timingSafeEqualStr(session.pwVer, expectedPwVer))) {
    return null;
  }

  let effectiveUser = user;
  let isImpersonating = false;

  if (user.role === 'admin' && session.impUid && session.impUid !== user.id) {
    const target = await env.DB.prepare(
      'SELECT id, username, display_name, role, status FROM users WHERE id = ?'
    ).bind(session.impUid).first();
    if (target && target.role !== 'admin') {
      effectiveUser = target;
      isImpersonating = true;
    }
  }

  return {
    session,
    pwVer: expectedPwVer,
    user: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      role: user.role,
      status: user.status
    },
    effectiveUser: {
      id: effectiveUser.id,
      username: effectiveUser.username,
      displayName: effectiveUser.display_name,
      role: effectiveUser.role,
      status: effectiveUser.status
    },
    isImpersonating
  };
}

export async function bootstrapAdminIfNeeded(inputUser, inputPass, env) {
  if (!env.DB || !env.STUDIO_AUTH_PASS) return null;
  const adminCountRow = await env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'"
  ).first();
  if ((adminCountRow?.cnt || 0) > 0) return null;

  const expectedUser = (env.STUDIO_AUTH_USER && String(env.STUDIO_AUTH_USER).trim()) || DEFAULT_ADMIN_USER;
  const [uOk, pOk] = await Promise.all([
    timingSafeEqualStr(inputUser.toLowerCase(), expectedUser.toLowerCase()),
    timingSafeEqualStr(inputPass, String(env.STUDIO_AUTH_PASS))
  ]);
  if (!uOk || !pOk) return null;

  const now = new Date().toISOString();
  const pwHash = await hashPassword(inputPass);
  const adminId = 'usr_admin_root';
  await env.DB.prepare(
    `INSERT OR IGNORE INTO users (id, username, display_name, password_hash, role, status, created_at, last_login_at)
     VALUES (?, ?, ?, ?, 'admin', 'active', ?, ?)`
  ).bind(adminId, expectedUser.toLowerCase(), 'Alfin Raditya', pwHash, now, now).run();

  return env.DB.prepare(
    'SELECT id, username, display_name, password_hash, role, status FROM users WHERE id = ?'
  ).bind(adminId).first();
}
