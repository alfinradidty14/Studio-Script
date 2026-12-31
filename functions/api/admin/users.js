import {
  SESSION_LONG_SEC,
  buildCookieHeader,
  createSessionToken,
  generateInviteCode,
  hashPassword,
  jsonResponse
} from '../../_lib/auth.js';

export async function onRequestGet(context) {
  const { env } = context;
  const auth = context.data.auth;
  if (!auth || auth.user?.role !== 'admin') {
    return jsonResponse({ error: 'Forbidden. Khusus Super Admin.' }, 403);
  }

  const usersRes = await env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.role, u.status, u.created_at, u.last_login_at,
            COALESCE(w.project_count, 0) AS project_count,
            w.updated_at AS workspace_updated_at
     FROM users u
     LEFT JOIN workspaces w ON w.user_id = u.id
     ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.created_at DESC`
  ).all();

  const invitesRes = await env.DB.prepare(
    `SELECT i.code, i.note, i.created_by, i.used_by, i.used_at, i.expires_at, i.created_at,
            u.username AS used_by_username, u.display_name AS used_by_name
     FROM invite_codes i
     LEFT JOIN users u ON u.id = i.used_by
     ORDER BY i.created_at DESC
     LIMIT 60`
  ).all();

  return jsonResponse({
    users: usersRes.results || [],
    invites: invitesRes.results || [],
    currentUserId: auth.user.id,
    impersonatingUserId: auth.isImpersonating ? auth.effectiveUser.id : null
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = context.data.auth;
  if (!auth || auth.user?.role !== 'admin') {
    return jsonResponse({ error: 'Forbidden. Khusus Super Admin.' }, 403);
  }
  const isHttps = new URL(request.url).protocol === 'https:';

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Payload JSON tidak valid.' }, 400);
  }

  const action = String(body?.action || '');

  // Security isolation: while viewing a member's workspace, ONLY stop_impersonate is permitted
  if (auth.isImpersonating && action !== 'stop_impersonate') {
    return jsonResponse({ error: 'Kembali ke akun Admin terlebih dahulu untuk menjalankan aksi admin.' }, 403);
  }

  // 1. Generate new single-use Invite / Verification Code
  if (action === 'create_invite') {
    const note = String(body.note || '').trim().slice(0, 80);
    const days = Math.max(1, Math.min(90, parseInt(body.expiresDays, 10) || 7));
    const code = generateInviteCode();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();

    await env.DB.prepare(
      `INSERT INTO invite_codes (code, note, created_by, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(code, note, auth.user.id, expiresAt, now.toISOString()).run();

    return jsonResponse({ ok: true, code, note, expiresAt });
  }

  // 2. Revoke / Delete an invite code
  if (action === 'delete_invite') {
    const code = String(body.code || '').trim().toUpperCase();
    if (!code) return jsonResponse({ error: 'Kode wajib diisi.' }, 400);
    await env.DB.prepare('DELETE FROM invite_codes WHERE UPPER(code) = ?').bind(code).run();
    return jsonResponse({ ok: true });
  }

  // 3. Super Admin Impersonation -> Open Member's Isolated Workspace
  if (action === 'impersonate') {
    const targetId = String(body.userId || '').trim();
    if (!targetId) return jsonResponse({ error: 'User ID wajib diisi.' }, 400);
    const target = await env.DB.prepare(
      'SELECT id, username, display_name, role FROM users WHERE id = ?'
    ).bind(targetId).first();
    if (!target) return jsonResponse({ error: 'User tidak ditemukan.' }, 404);
    if (target.role === 'admin' && target.id !== auth.user.id) {
      return jsonResponse({ error: 'Tidak dapat meng-impersonate akun Admin lain.' }, 403);
    }

    const nextImp = target.id === auth.user.id ? null : target.id;
    const token = await createSessionToken(
      { uid: auth.user.id, role: auth.user.role, impUid: nextImp, pwVer: auth.pwVer, ttlSec: SESSION_LONG_SEC },
      env
    );
    return jsonResponse(
      { ok: true, impersonating: nextImp ? target : null },
      200,
      { 'Set-Cookie': buildCookieHeader(token, SESSION_LONG_SEC, isHttps) }
    );
  }

  // 4. Stop Impersonation -> Return to Admin's own workspace
  if (action === 'stop_impersonate') {
    const token = await createSessionToken(
      { uid: auth.user.id, role: auth.user.role, impUid: null, pwVer: auth.pwVer, ttlSec: SESSION_LONG_SEC },
      env
    );
    return jsonResponse(
      { ok: true },
      200,
      { 'Set-Cookie': buildCookieHeader(token, SESSION_LONG_SEC, isHttps) }
    );
  }

  // 5. Toggle Member Active / Suspended Status
  if (action === 'toggle_status') {
    const targetId = String(body.userId || '').trim();
    if (!targetId || targetId === auth.user.id) {
      return jsonResponse({ error: 'Tidak dapat menonaktifkan akun Admin sendiri.' }, 400);
    }
    const target = await env.DB.prepare('SELECT id, role, status FROM users WHERE id = ?')
      .bind(targetId)
      .first();
    if (!target) return jsonResponse({ error: 'User tidak ditemukan.' }, 404);
    if (target.role === 'admin') {
      return jsonResponse({ error: 'Tidak dapat menonaktifkan akun Admin.' }, 403);
    }
    const nextStatus = target.status === 'active' ? 'suspended' : 'active';
    await env.DB.prepare('UPDATE users SET status = ? WHERE id = ?')
      .bind(nextStatus, targetId)
      .run();
    return jsonResponse({ ok: true, status: nextStatus });
  }

  // 6. Admin Reset Member Password
  if (action === 'reset_password') {
    const targetId = String(body.userId || '').trim();
    const newPw = String(body.newPassword || '');
    if (!targetId || newPw.length < 6) {
      return jsonResponse({ error: 'Password baru minimal 6 karakter.' }, 400);
    }
    const target = await env.DB.prepare('SELECT id, role FROM users WHERE id = ?').bind(targetId).first();
    if (!target) return jsonResponse({ error: 'User tidak ditemukan.' }, 404);
    if (target.role === 'admin') {
      return jsonResponse({ error: 'Gunakan Pengaturan Akun untuk mengubah password Admin.' }, 403);
    }
    const pwHash = await hashPassword(newPw);
    await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .bind(pwHash, targetId)
      .run();
    return jsonResponse({ ok: true });
  }

  // 7. Delete Member & Their Workspace
  if (action === 'delete_user') {
    const targetId = String(body.userId || '').trim();
    if (!targetId || targetId === auth.user.id) {
      return jsonResponse({ error: 'Tidak dapat menghapus akun Admin sendiri.' }, 400);
    }
    const target = await env.DB.prepare('SELECT id, role FROM users WHERE id = ?').bind(targetId).first();
    if (target && target.role === 'admin') {
      return jsonResponse({ error: 'Tidak dapat menghapus akun Admin.' }, 403);
    }
    await env.DB.prepare('DELETE FROM workspaces WHERE user_id = ?').bind(targetId).run();
    await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(targetId).run();
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: 'Action admin tidak dikenali.' }, 400);
}
