import {
  SESSION_LONG_SEC,
  buildCookieHeader,
  computePasswordVersion,
  createSessionToken,
  hashPassword,
  jsonResponse,
  verifyPassword
} from '../_lib/auth.js';

export async function onRequestGet(context) {
  const auth = context.data.auth;
  return jsonResponse({
    user: auth.user,
    effectiveUser: auth.effectiveUser,
    isImpersonating: auth.isImpersonating
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = context.data.auth;
  if (!auth) return jsonResponse({ error: 'Unauthorized.' }, 401);
  if (auth.isImpersonating) {
    return jsonResponse({ error: 'Kembali ke akun Admin terlebih dahulu untuk mengubah pengaturan akun.' }, 403);
  }
  const isHttps = new URL(request.url).protocol === 'https:';

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Body JSON tidak valid.' }, 400);
  }

  if (body?.action === 'update_profile') {
    const nextName = String(body.displayName || '').trim().slice(0, 60);
    if (nextName.length < 2) {
      return jsonResponse({ error: 'Nama tampilan minimal 2 karakter.' }, 400);
    }
    await env.DB.prepare('UPDATE users SET display_name = ? WHERE id = ?')
      .bind(nextName, auth.user.id)
      .run();
    return jsonResponse({ ok: true, displayName: nextName });
  }

  if (body?.action === 'change_password') {
    const curPw = String(body.currentPassword || '');
    const newPw = String(body.newPassword || '');
    if (newPw.length < 6) {
      return jsonResponse({ error: 'Password baru minimal 6 karakter.' }, 400);
    }
    const row = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?')
      .bind(auth.user.id)
      .first();
    if (!row || !(await verifyPassword(curPw, row.password_hash))) {
      return jsonResponse({ error: 'Password saat ini salah.' }, 400);
    }
    const nextHash = await hashPassword(newPw);
    await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .bind(nextHash, auth.user.id)
      .run();
    const newPwVer = await computePasswordVersion(nextHash);
    const refreshedToken = await createSessionToken(
      { uid: auth.user.id, role: auth.user.role, impUid: null, pwVer: newPwVer, ttlSec: SESSION_LONG_SEC },
      env
    );
    return jsonResponse(
      { ok: true },
      200,
      { 'Set-Cookie': buildCookieHeader(refreshedToken, SESSION_LONG_SEC, isHttps) }
    );
  }

  return jsonResponse({ error: 'Action tidak dikenali.' }, 400);
}
