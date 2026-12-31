import {
  COOKIE_NAME,
  SESSION_LONG_SEC,
  SESSION_SHORT_SEC,
  bootstrapAdminIfNeeded,
  buildCookieHeader,
  createSessionToken,
  generateRandomId,
  getAuthContext,
  hashPassword,
  jsonResponse,
  verifyPassword
} from './_lib/auth.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeNextPath(rawNext) {
  if (!rawNext || typeof rawNext !== 'string') return '/';
  if (!rawNext.startsWith('/') || rawNext.startsWith('//') || rawNext.startsWith('/_studio_auth')) {
    return '/';
  }
  return rawNext;
}

function renderAuthHtml({
  mode = 'login',
  errorMsg = '',
  successMsg = '',
  setupMissing = false,
  nextPath = '/',
  prefillUser = '',
  prefillName = '',
  prefillCode = ''
}) {
  const isReg = mode === 'register';
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${isReg ? 'Daftar Akun' : 'Sign In'} — Aphi Studio Project</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root {
      --bg: #0f1117;
      --panel: #171a23;
      --panel-border: rgba(255, 255, 255, 0.09);
      --text: #f8fafc;
      --muted: #94a3b8;
      --crimson: #f02d5e;
      --accent: #4361ee;
      --accent-hover: #3451d6;
      --input-bg: #0e1016;
      --input-border: rgba(255, 255, 255, 0.14);
    }
    html, body { min-height: 100%; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
      background:
        radial-gradient(900px 500px at 15% -10%, rgba(240, 45, 94, 0.16), transparent 60%),
        radial-gradient(800px 500px at 90% 110%, rgba(67, 97, 238, 0.18), transparent 60%),
        var(--bg);
      color: var(--text);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 28px 16px;
      -webkit-font-smoothing: antialiased;
    }
    .shell { width: 100%; max-width: 424px; }
    .brand {
      display: flex; align-items: center; justify-content: center;
      gap: 12px; margin-bottom: 22px;
    }
    .brand-tile {
      width: 42px; height: 42px; border-radius: 10px;
      background: var(--crimson); display: flex; align-items: center; justify-content: center;
      color: #fff; box-shadow: 0 10px 28px rgba(240, 45, 94, 0.35); flex-shrink: 0;
    }
    .brand-text h1 { font-size: 16px; font-weight: 700; letter-spacing: -0.01em; color: #fff; line-height: 1.2; }
    .brand-text p { font-size: 11.5px; color: var(--muted); margin-top: 2px; }
    .card {
      background: var(--panel); border: 1px solid var(--panel-border);
      border-radius: 14px; padding: 22px 24px 24px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    .tabs {
      display: grid; grid-template-columns: 1fr 1fr; gap: 6px;
      background: #0e1016; padding: 4px; border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.07); margin-bottom: 20px;
    }
    .tab-btn {
      border: none; background: transparent; color: var(--muted);
      font-size: 12.5px; font-weight: 600; padding: 9px 10px; border-radius: 7px;
      cursor: pointer; transition: all 0.15s;
    }
    .tab-btn.active {
      background: #222736; color: #fff; box-shadow: 0 2px 8px rgba(0,0,0,0.3);
    }
    .card-head { margin-bottom: 18px; }
    .card-head h2 { font-size: 17px; font-weight: 700; letter-spacing: -0.02em; color: #fff; }
    .card-head p { font-size: 12px; color: var(--muted); margin-top: 4px; line-height: 1.5; }
    .alert {
      border-radius: 9px; padding: 10px 12px; font-size: 12px; line-height: 1.45; margin-bottom: 14px;
    }
    .alert-error { background: rgba(240, 45, 94, 0.13); border: 1px solid rgba(240, 45, 94, 0.4); color: #fda4af; }
    .alert-warn { background: rgba(245, 158, 11, 0.13); border: 1px solid rgba(245, 158, 11, 0.4); color: #fcd34d; }
    .alert-ok { background: rgba(16, 185, 129, 0.13); border: 1px solid rgba(16, 185, 129, 0.4); color: #6ee7b7; }
    .alert code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px;
      background: rgba(0, 0, 0, 0.35); padding: 1px 5px; border-radius: 4px; color: #fff;
    }
    .field { margin-bottom: 13px; }
    .field label { display: block; font-size: 11.5px; font-weight: 600; color: #cbd5e1; margin-bottom: 5px; }
    .field-hint { font-size: 10.5px; color: #64748b; margin-top: 4px; }
    .input-wrap { position: relative; }
    .field input[type="text"],
    .field input[type="password"] {
      width: 100%; height: 41px; padding: 0 13px; border-radius: 9px;
      border: 1px solid var(--input-border); background: var(--input-bg);
      color: #fff; font-size: 13.5px; outline: none; transition: border-color 0.15s, box-shadow 0.15s;
    }
    .field input.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; text-transform: uppercase; letter-spacing: 0.08em; }
    .field input[type="password"] { padding-right: 46px; }
    .field input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(67, 97, 238, 0.22); }
    .toggle-pw {
      position: absolute; right: 10px; top: 50%; transform: translateY(-50%);
      background: none; border: none; color: var(--muted); cursor: pointer;
      font-size: 11px; font-weight: 600; padding: 4px 6px; border-radius: 5px;
    }
    .toggle-pw:hover { color: #fff; }
    .row-opts {
      display: flex; align-items: center; justify-content: space-between;
      margin: 4px 0 16px; font-size: 12px; color: var(--muted);
    }
    .check-label { display: inline-flex; align-items: center; gap: 7px; cursor: pointer; user-select: none; }
    .check-label input { accent-color: var(--accent); width: 14px; height: 14px; }
    .btn-submit {
      width: 100%; height: 42px; border: none; border-radius: 9px;
      background: var(--accent); color: #fff; font-size: 13.5px; font-weight: 600;
      cursor: pointer; transition: background 0.15s, transform 0.08s;
      box-shadow: 0 10px 24px rgba(67, 97, 238, 0.3);
    }
    .btn-submit:hover { background: var(--accent-hover); }
    .btn-submit:active { transform: translateY(1px); }
    .btn-submit:disabled { opacity: 0.5; cursor: not-allowed; }
    .hidden { display: none; }
    .foot { text-align: center; margin-top: 18px; font-size: 11px; color: #64748b; }
    .badge {
      display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px;
      border-radius: 999px; background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.08); font-size: 10.5px; color: #94a3b8; margin-top: 10px;
    }
    .dot { width: 6px; height: 6px; border-radius: 999px; background: #10b981; }
  </style>
</head>
<body>
  <main class="shell">
    <div class="brand">
      <div class="brand-tile" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8A2.5 2.5 0 0 1 17.5 16H9l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5v-8Z"/>
          <line x1="8" y1="8" x2="16" y2="8"/>
          <line x1="8" y1="11.5" x2="13.5" y2="11.5"/>
        </svg>
      </div>
      <div class="brand-text">
        <h1>Aphi Studio Project</h1>
        <p>studio.aphistudio.my.id • Cloud Production Suite</p>
      </div>
    </div>

    <section class="card">
      <div class="tabs" role="tablist">
        <button type="button" id="tab-login" class="tab-btn ${!isReg ? 'active' : ''}" onclick="setAuthTab('login')">Masuk Akun</button>
        <button type="button" id="tab-register" class="tab-btn ${isReg ? 'active' : ''}" onclick="setAuthTab('register')">Daftar (Kode Admin)</button>
      </div>

      ${setupMissing ? `<div class="alert alert-warn"><strong>Inisialisasi Admin:</strong> Pasang secret <code>STUDIO_AUTH_PASS</code> di Cloudflare Pages (<em>Settings → Variables and Secrets</em>) lalu login dengan username <code>alfin</code> untuk mengaktifkan akun Super Admin pertama kali.</div>` : ''}
      ${errorMsg ? `<div class="alert alert-error">${escapeHtml(errorMsg)}</div>` : ''}
      ${successMsg ? `<div class="alert alert-ok">${escapeHtml(successMsg)}</div>` : ''}

      <!-- TAB 1: LOGIN -->
      <div id="pane-login" class="${isReg ? 'hidden' : ''}">
        <div class="card-head">
          <h2>Sign in to Workspace</h2>
          <p>Masuk ke database proyek & naskah pribadi Anda di server Aphi Studio.</p>
        </div>
        <form method="POST" action="/_studio_auth/login" autocomplete="on">
          <input type="hidden" name="next" value="${escapeHtml(nextPath)}" />
          <div class="field">
            <label for="login-username">Username</label>
            <input id="login-username" name="username" type="text" required autocomplete="username"
              placeholder="alfin" value="${escapeHtml(prefillUser)}" ${!isReg ? 'autofocus' : ''} />
          </div>
          <div class="field">
            <label for="login-password">Password</label>
            <div class="input-wrap">
              <input id="login-password" name="password" type="password" required autocomplete="current-password" placeholder="••••••••••••" />
              <button type="button" class="toggle-pw" onclick="togglePw('login-password', this)">Show</button>
            </div>
          </div>
          <div class="row-opts">
            <label class="check-label">
              <input type="checkbox" name="remember" value="1" checked />
              <span>Tetap masuk (30 hari)</span>
            </label>
            <span>D1 Cloud Sync</span>
          </div>
          <button type="submit" class="btn-submit" ${setupMissing ? 'disabled' : ''}>Masuk ke Studio</button>
        </form>
      </div>

      <!-- TAB 2: REGISTER WITH ADMIN INVITE CODE -->
      <div id="pane-register" class="${!isReg ? 'hidden' : ''}">
        <div class="card-head">
          <h2>Daftar Akun Produksi Baru</h2>
          <p>Buat akun dengan database proyek terpisah. Membutuhkan <strong>Kode Verifikasi</strong> dari Admin Aphi Studio.</p>
        </div>
        <form method="POST" action="/_studio_auth/register" autocomplete="off">
          <div class="field">
            <label for="reg-code">Kode Verifikasi dari Admin</label>
            <input id="reg-code" name="invite_code" type="text" required class="mono"
              placeholder="APHI-XXXX-XXXX" value="${escapeHtml(prefillCode)}" ${isReg ? 'autofocus' : ''} />
          </div>
          <div class="field">
            <label for="reg-name">Nama Lengkap</label>
            <input id="reg-name" name="display_name" type="text" required
              placeholder="Nama Anda (mis. Budi Santoso)" value="${escapeHtml(prefillName)}" />
          </div>
          <div class="field">
            <label for="reg-username">Username</label>
            <input id="reg-username" name="username" type="text" required
              placeholder="huruf kecil / angka (min. 3 karakter)" value="${escapeHtml(prefillUser)}" />
            <div class="field-hint">Hanya huruf kecil, angka, titik, atau garis bawah.</div>
          </div>
          <div class="field">
            <label for="reg-password">Password</label>
            <div class="input-wrap">
              <input id="reg-password" name="password" type="password" required minlength="6" placeholder="Minimal 6 karakter" />
              <button type="button" class="toggle-pw" onclick="togglePw('reg-password', this)">Show</button>
            </div>
          </div>
          <div class="field">
            <label for="reg-password2">Konfirmasi Password</label>
            <input id="reg-password2" name="password_confirm" type="password" required minlength="6" placeholder="Ulangi password" />
          </div>
          <button type="submit" class="btn-submit" ${setupMissing ? 'disabled' : ''}>Verifikasi &amp; Buat Akun</button>
        </form>
      </div>
    </section>

    <div class="foot">
      <div>&copy; Aphi Studio Production • Multi-Tenant Cloud Server</div>
      <div class="badge"><span class="dot"></span> Cloudflare D1 + Edge Auth</div>
    </div>
  </main>

  <script>
    function setAuthTab(tab) {
      var isReg = tab === 'register';
      document.getElementById('tab-login').classList.toggle('active', !isReg);
      document.getElementById('tab-register').classList.toggle('active', isReg);
      document.getElementById('pane-login').classList.toggle('hidden', isReg);
      document.getElementById('pane-register').classList.toggle('hidden', !isReg);
    }
    function togglePw(id, btn) {
      var inp = document.getElementById(id);
      if (!inp) return;
      var isPw = inp.type === 'password';
      inp.type = isPw ? 'text' : 'password';
      btn.textContent = isPw ? 'Hide' : 'Show';
    }
  </script>
</body>
</html>`;
}

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow'
    }
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const isHttps = url.protocol === 'https:';

  if (!env.DB) {
    return htmlResponse(
      renderAuthHtml({ errorMsg: 'Database Cloudflare D1 (binding DB) belum terhubung.' }),
      503
    );
  }

  // 1. LOGOUT
  if (url.pathname === '/_studio_auth/logout') {
    return new Response(null, {
      status: 303,
      headers: {
        Location: '/',
        'Set-Cookie': buildCookieHeader('', 0, isHttps),
        'Cache-Control': 'no-store, private'
      }
    });
  }

  // 2. LOGIN SUBMISSION
  if (url.pathname === '/_studio_auth/login' && request.method === 'POST') {
    let form;
    try {
      form = await request.formData();
    } catch {
      return htmlResponse(renderAuthHtml({ errorMsg: 'Permintaan login tidak valid.' }), 400);
    }

    const inputUser = String(form.get('username') || '').trim().toLowerCase();
    const inputPass = String(form.get('password') || '');
    const remember = String(form.get('remember') || '') === '1';
    const nextPath = sanitizeNextPath(String(form.get('next') || '/'));

    let user = await env.DB.prepare(
      'SELECT id, username, display_name, password_hash, role, status FROM users WHERE LOWER(username) = ?'
    ).bind(inputUser).first();

    let authenticatedUser = null;
    if (user) {
      if (user.status !== 'active') {
        return htmlResponse(
          renderAuthHtml({
            errorMsg: 'Akun ini sedang dinonaktifkan oleh Admin Aphi Studio.',
            nextPath,
            prefillUser: inputUser
          }),
          403
        );
      }
      const ok = await verifyPassword(inputPass, user.password_hash);
      if (ok) {
        authenticatedUser = user;
        await env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?')
          .bind(new Date().toISOString(), user.id)
          .run();
      }
    } else {
      // First-time Super Admin bootstrap using STUDIO_AUTH_USER + STUDIO_AUTH_PASS secret
      authenticatedUser = await bootstrapAdminIfNeeded(inputUser, inputPass, env);
    }

    if (!authenticatedUser) {
      return htmlResponse(
        renderAuthHtml({
          errorMsg: 'Username atau password salah. Silakan coba lagi.',
          nextPath,
          prefillUser: inputUser
        }),
        401
      );
    }

    const ttlSec = remember ? SESSION_LONG_SEC : SESSION_SHORT_SEC;
    const token = await createSessionToken(
      { uid: authenticatedUser.id, role: authenticatedUser.role, impUid: null, ttlSec },
      env
    );
    return new Response(null, {
      status: 303,
      headers: {
        Location: nextPath,
        'Set-Cookie': buildCookieHeader(token, ttlSec, isHttps),
        'Cache-Control': 'no-store, private'
      }
    });
  }

  // 3. MEMBER REGISTRATION WITH ADMIN INVITE CODE
  if (url.pathname === '/_studio_auth/register' && request.method === 'POST') {
    let form;
    try {
      form = await request.formData();
    } catch {
      return htmlResponse(renderAuthHtml({ mode: 'register', errorMsg: 'Permintaan pendaftaran tidak valid.' }), 400);
    }

    const code = String(form.get('invite_code') || '').trim().toUpperCase();
    const displayName = String(form.get('display_name') || '').trim();
    const username = String(form.get('username') || '').trim().toLowerCase();
    const password = String(form.get('password') || '');
    const passwordConfirm = String(form.get('password_confirm') || '');

    const failReg = (msg, status = 400) =>
      htmlResponse(
        renderAuthHtml({
          mode: 'register',
          errorMsg: msg,
          prefillUser: username,
          prefillName: displayName,
          prefillCode: code
        }),
        status
      );

    if (!code) return failReg('Kode verifikasi dari Admin wajib diisi.');
    if (!displayName || displayName.length < 2) return failReg('Nama lengkap minimal 2 karakter.');
    if (!/^[a-z0-9._-]{3,28}$/.test(username)) {
      return failReg('Username harus 3–28 karakter (huruf kecil, angka, titik, atau garis bawah).');
    }
    if (password.length < 6) return failReg('Password minimal 6 karakter.');
    if (password !== passwordConfirm) return failReg('Konfirmasi password tidak cocok.');

    const invite = await env.DB.prepare(
      'SELECT code, used_by, expires_at FROM invite_codes WHERE UPPER(code) = ?'
    ).bind(code).first();

    if (!invite) return failReg('Kode verifikasi tidak valid atau tidak ditemukan.', 403);
    if (invite.used_by) return failReg('Kode verifikasi ini sudah pernah digunakan.', 403);
    if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) {
      return failReg('Kode verifikasi sudah kedaluwarsa. Minta kode baru ke Admin.', 403);
    }

    const existingUser = await env.DB.prepare(
      'SELECT id FROM users WHERE LOWER(username) = ?'
    ).bind(username).first();
    if (existingUser) return failReg('Username sudah terdaftar. Pilih username lain.', 409);

    const now = new Date().toISOString();
    const userId = generateRandomId('usr');
    const pwHash = await hashPassword(password);

    // Claim invite code atomically (only if still unused)
    const claimRes = await env.DB.prepare(
      'UPDATE invite_codes SET used_by = ?, used_at = ? WHERE UPPER(code) = ? AND used_by IS NULL'
    ).bind(userId, now, code).run();

    if (!claimRes.meta || claimRes.meta.changes === 0) {
      return failReg('Kode verifikasi baru saja terpakai. Minta kode baru ke Admin.', 409);
    }

    await env.DB.prepare(
      `INSERT INTO users (id, username, display_name, password_hash, role, status, created_at, last_login_at)
       VALUES (?, ?, ?, ?, 'member', 'active', ?, ?)`
    ).bind(userId, username, displayName, pwHash, now, now).run();

    const token = await createSessionToken(
      { uid: userId, role: 'member', impUid: null, ttlSec: SESSION_LONG_SEC },
      env
    );
    return new Response(null, {
      status: 303,
      headers: {
        Location: '/',
        'Set-Cookie': buildCookieHeader(token, SESSION_LONG_SEC, isHttps),
        'Cache-Control': 'no-store, private'
      }
    });
  }

  // 4. AUTHENTICATION GUARD FOR APP & API
  const auth = await getAuthContext(request, env);

  if (url.pathname.startsWith('/api/')) {
    if (!auth) return jsonResponse({ error: 'Unauthorized. Silakan login terlebih dahulu.' }, 401);
    if (url.pathname.startsWith('/api/admin/') && auth.user.role !== 'admin') {
      return jsonResponse({ error: 'Forbidden. Khusus Super Admin.' }, 403);
    }
    context.data.auth = auth;
    return context.next();
  }

  if (!auth) {
    const adminRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").first();
    const setupMissing = (adminRow?.cnt || 0) === 0 && !env.STUDIO_AUTH_PASS;
    const requested = sanitizeNextPath(url.pathname + url.search);
    const tabMode = url.searchParams.get('mode') === 'register' ? 'register' : 'login';
    return htmlResponse(renderAuthHtml({ mode: tabMode, setupMissing, nextPath: requested }), 200);
  }

  const response = await context.next();
  const secured = new Response(response.body, response);
  secured.headers.set('X-Robots-Tag', 'noindex, nofollow');
  const ct = secured.headers.get('Content-Type') || '';
  if (ct.includes('text/html')) {
    secured.headers.set('Cache-Control', 'private, no-store');
  }
  return secured;
}
