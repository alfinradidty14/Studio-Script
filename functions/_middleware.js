import {
  COOKIE_NAME,
  DEFAULT_ADMIN_USER,
  SESSION_LONG_SEC,
  SESSION_SHORT_SEC,
  bootstrapAdminIfNeeded,
  buildCookieHeader,
  clearFailedAuthAttempts,
  computePasswordVersion,
  createSessionToken,
  generateRandomId,
  getAuthContext,
  hashPassword,
  isRateLimited,
  isSameOriginRequest,
  jsonResponse,
  recordFailedAuthAttempt,
  verifyPassword
} from './_lib/auth.js';

const RESERVED_USERNAMES = new Set(['admin', 'administrator', 'root', 'superadmin', 'system', 'support', 'aphistudio']);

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
  <title>${isReg ? 'Sign Up' : 'Sign In'} — Aphi Studio Project</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Courier+Prime:wght@400;700&display=swap" rel="stylesheet" />
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root {
      --bg: #08090d;
      --surface: #11131b;
      --sb-blue: #3b66f5;
      --sb-blue-soft: #5c7cfa;
      --sb-crimson: #f02d5e;
      --script-cream: #f4edc8;
      --script-ink: #11131b;
      --text: #f8fafc;
      --muted: #8b93a7;
      --border: rgba(255, 255, 255, 0.14);
      --border-focus: #5c7cfa;
    }
    html, body { height: 100%; }
    body {
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      -webkit-font-smoothing: antialiased;
      overflow-x: hidden;
    }

    /* 50/50 Split-Screen Editorial Layout */
    .split-layout {
      min-height: 100dvh;
      display: grid;
      grid-template-columns: minmax(440px, 1.06fr) minmax(380px, 1fr);
      background: var(--bg);
    }

    /* LEFT PANEL: STUDIOBINDER BENTO MOSAIC SHOWCASE */
    .bento-stage {
      position: relative;
      padding: 18px;
      display: flex;
      align-items: stretch;
      justify-content: center;
      overflow: hidden;
    }
    .bento-frame {
      position: relative;
      width: 100%;
      border-radius: 26px;
      overflow: hidden;
      background: #0d1018;
      border: 1px solid rgba(255, 255, 255, 0.06);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    /* Subtle atmospheric studio bokeh backdrop */
    .bento-frame::before {
      content: "";
      position: absolute;
      inset: 0;
      background:
        radial-gradient(240px 240px at 18% 22%, rgba(92, 124, 250, 0.22), transparent 70%),
        radial-gradient(280px 280px at 80% 78%, rgba(240, 45, 94, 0.16), transparent 70%),
        radial-gradient(220px 220px at 70% 18%, rgba(59, 102, 245, 0.15), transparent 70%),
        linear-gradient(160deg, #101422 0%, #090b11 100%);
      pointer-events: none;
    }

    .bento-grid {
      position: relative;
      z-index: 2;
      display: grid;
      grid-template-columns: repeat(2, minmax(170px, 214px));
      grid-auto-rows: minmax(170px, 214px);
      gap: 14px;
      padding: 28px;
    }

    .tile {
      position: relative;
      border-radius: 24px;
      padding: 22px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .tile:hover { transform: translateY(-3px); }

    .tile-glass {
      background: linear-gradient(145deg, rgba(255, 255, 255, 0.07), rgba(255, 255, 255, 0.02));
      border: 1px solid rgba(255, 255, 255, 0.09);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
    }
    .tile-glass::after {
      content: "";
      position: absolute;
      inset: 0;
      background:
        radial-gradient(circle at 28% 35%, rgba(148, 163, 184, 0.22) 0%, transparent 48%),
        radial-gradient(circle at 76% 68%, rgba(92, 124, 250, 0.18) 0%, transparent 46%);
      pointer-events: none;
    }

    .tile-blue {
      background: linear-gradient(155deg, #4b74ff 0%, #3156d8 100%);
      color: #ffffff;
      box-shadow: 0 18px 40px rgba(59, 102, 245, 0.28);
    }
    .tile-blue::before {
      content: "";
      position: absolute;
      inset: 0;
      background-image: radial-gradient(rgba(255, 255, 255, 0.22) 1px, transparent 1px);
      background-size: 16px 16px;
      opacity: 0.45;
      pointer-events: none;
    }

    .tile-brand {
      background: linear-gradient(145deg, #f02d5e 0%, #c81e4b 100%);
      color: #ffffff;
      align-items: center;
      justify-content: center;
      box-shadow: 0 18px 42px rgba(240, 45, 94, 0.32);
    }

    .tile-cream {
      background: var(--script-cream);
      color: var(--script-ink);
      box-shadow: 0 16px 36px rgba(0, 0, 0, 0.26);
    }

    .tile-plus {
      font-size: 20px;
      font-weight: 400;
      line-height: 1;
      opacity: 0.72;
    }
    .tile-copy {
      position: relative;
      z-index: 2;
      font-size: 19px;
      font-weight: 600;
      line-height: 1.24;
      letter-spacing: -0.025em;
    }
    .tile-copy-sm {
      position: relative;
      z-index: 2;
      font-size: 18px;
      font-weight: 600;
      line-height: 1.28;
      letter-spacing: -0.02em;
    }
    .tile-script-meta {
      position: relative;
      z-index: 2;
      font-family: "Courier Prime", ui-monospace, monospace;
      font-size: 11px;
      color: rgba(248, 250, 252, 0.65);
      line-height: 1.5;
    }
    .tile-script-meta strong {
      display: block;
      color: #fff;
      font-size: 11.5px;
      letter-spacing: 0.04em;
      margin-bottom: 4px;
    }
    .tile-pill {
      position: relative;
      z-index: 2;
      align-self: flex-start;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.1);
      border: 1px solid rgba(255, 255, 255, 0.14);
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: rgba(255, 255, 255, 0.85);
    }

    /* RIGHT PANEL: CLEAN USER-FRIENDLY FORM */
    .auth-stage {
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 28px 44px;
      min-height: 100dvh;
    }
    .auth-topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .brand-inline {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      text-decoration: none;
      color: #fff;
    }
    .brand-dot-tile {
      width: 28px;
      height: 28px;
      border-radius: 7px;
      background: var(--sb-crimson);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #fff;
    }
    .brand-inline span {
      font-size: 13px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }
    .domain-pill {
      font-size: 11px;
      font-weight: 500;
      color: var(--muted);
      padding: 5px 11px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.09);
      background: rgba(255, 255, 255, 0.03);
    }

    .auth-body {
      width: 100%;
      max-width: 390px;
      margin: auto;
      padding: 24px 0;
    }
    .auth-head {
      margin-bottom: 26px;
    }
    .auth-head h1 {
      font-size: 32px;
      font-weight: 700;
      letter-spacing: -0.03em;
      color: #ffffff;
      line-height: 1.15;
    }
    .auth-head p {
      font-size: 13.5px;
      color: var(--muted);
      margin-top: 8px;
      line-height: 1.55;
    }

    .alert {
      border-radius: 12px;
      padding: 11px 14px;
      font-size: 12.5px;
      line-height: 1.5;
      margin-bottom: 18px;
    }
    .alert-error {
      background: rgba(240, 45, 94, 0.12);
      border: 1px solid rgba(240, 45, 94, 0.42);
      color: #fda4af;
    }
    .alert-warn {
      background: rgba(245, 158, 11, 0.12);
      border: 1px solid rgba(245, 158, 11, 0.42);
      color: #fcd34d;
    }
    .alert-ok {
      background: rgba(16, 185, 129, 0.12);
      border: 1px solid rgba(16, 185, 129, 0.42);
      color: #6ee7b7;
    }
    .alert code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      background: rgba(0, 0, 0, 0.4);
      padding: 2px 5px;
      border-radius: 4px;
      color: #fff;
    }

    /* Reference-Style Notched Floating Label Inputs */
    .form-grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }
    .field {
      position: relative;
      margin-bottom: 16px;
    }
    .field label {
      position: absolute;
      top: -8px;
      left: 14px;
      padding: 0 6px;
      background: var(--bg);
      font-size: 11px;
      font-weight: 500;
      color: var(--muted);
      z-index: 2;
      pointer-events: none;
      transition: color 0.15s;
    }
    .field:focus-within label {
      color: #93b4ff;
    }
    .field input[type="text"],
    .field input[type="password"] {
      width: 100%;
      height: 48px;
      padding: 0 16px;
      border-radius: 12px;
      border: 1px solid var(--border);
      background: transparent;
      color: #ffffff;
      font-size: 14px;
      outline: none;
      transition: border-color 0.15s, box-shadow 0.15s, background 0.15s;
    }
    .field input.has-toggle { padding-right: 54px; }
    .field input.mono {
      font-family: "Courier Prime", ui-monospace, monospace;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      font-weight: 700;
    }
    .field input::placeholder { color: #4a5164; }
    .field input:focus {
      border-color: var(--border-focus);
      background: rgba(59, 102, 245, 0.04);
      box-shadow: 0 0 0 3px rgba(59, 102, 245, 0.16);
    }

    .toggle-pw {
      position: absolute;
      right: 12px;
      top: 50%;
      transform: translateY(-50%);
      background: none;
      border: none;
      color: var(--muted);
      cursor: pointer;
      font-size: 11.5px;
      font-weight: 600;
      padding: 5px 7px;
      border-radius: 6px;
    }
    .toggle-pw:hover { color: #fff; background: rgba(255, 255, 255, 0.06); }

    .row-opts {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin: -2px 0 22px;
      font-size: 12.5px;
      color: var(--muted);
    }
    .check-label {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      cursor: pointer;
      user-select: none;
    }
    .check-label input {
      accent-color: var(--sb-blue);
      width: 15px;
      height: 15px;
    }

    /* Reference-Style High-Contrast Full-Pill Primary CTA */
    .btn-primary {
      width: 100%;
      height: 48px;
      border: none;
      border-radius: 999px;
      background: #ffffff;
      color: #0b0d14;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      transition: transform 0.1s, background 0.15s, box-shadow 0.15s;
      box-shadow: 0 10px 28px rgba(255, 255, 255, 0.1);
    }
    .btn-primary:hover {
      background: #edf2ff;
      box-shadow: 0 12px 32px rgba(92, 124, 250, 0.28);
    }
    .btn-primary:active { transform: scale(0.99); }
    .btn-primary:disabled { opacity: 0.45; cursor: not-allowed; }

    .divider {
      display: flex;
      align-items: center;
      gap: 12px;
      margin: 20px 0 16px;
      color: #5a6275;
      font-size: 12px;
    }
    .divider::before, .divider::after {
      content: "";
      flex: 1;
      height: 1px;
      background: rgba(255, 255, 255, 0.09);
    }

    .btn-secondary-pill {
      width: 100%;
      height: 44px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.11);
      background: #141720;
      color: #e2e8f0;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      transition: background 0.15s, border-color 0.15s;
    }
    .btn-secondary-pill:hover {
      background: #1b1f2c;
      border-color: rgba(255, 255, 255, 0.22);
      color: #ffffff;
    }

    .auth-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      color: #555e73;
      padding-top: 12px;
    }
    .status-live {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: #8b93a7;
    }
    .status-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: #10b981;
    }
    .hidden { display: none !important; }

    /* Mobile / Tablet Responsive */
    @media (max-width: 960px) {
      .split-layout {
        grid-template-columns: 1fr;
      }
      .bento-stage {
        padding: 14px 14px 0;
      }
      .bento-grid {
        grid-template-columns: repeat(3, 1fr);
        grid-auto-rows: 112px;
        gap: 10px;
        padding: 14px;
        width: 100%;
      }
      .tile { border-radius: 16px; padding: 13px; }
      .tile-copy, .tile-copy-sm { font-size: 13px; }
      .tile-plus { font-size: 15px; }
      .tile-glass { display: none; }
      .auth-stage {
        min-height: auto;
        padding: 20px 20px 28px;
      }
      .auth-body { padding: 16px 0; }
      .auth-head h1 { font-size: 26px; }
      .form-grid-2 { grid-template-columns: 1fr; gap: 0; }
      .field input[type="text"],
      .field input[type="password"] { font-size: 16px; }
    }
  </style>
</head>
<body>
  <div class="split-layout">
    <!-- LEFT: STUDIOBINDER BENTO EDITORIAL MOSAIC -->
    <aside class="bento-stage" aria-hidden="true">
      <div class="bento-frame">
        <div class="bento-grid">
          <div class="tile tile-glass">
            <span class="tile-pill">WGA Screenplay</span>
            <div class="tile-script-meta">
              <strong>INT. STUDIO - DAY</strong>
              US Letter pagination, Dual Dialogue &amp; WGA Revisions.
            </div>
          </div>

          <div class="tile tile-blue">
            <span class="tile-plus">+</span>
            <div class="tile-copy">Write Faster.<br />Shoot Smarter.</div>
          </div>

          <div class="tile tile-brand">
            <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8A2.5 2.5 0 0 1 17.5 16H9l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5v-8Z"/>
              <line x1="8" y1="8" x2="16" y2="8"/>
              <line x1="8" y1="11.5" x2="13.5" y2="11.5"/>
            </svg>
          </div>

          <div class="tile tile-cream">
            <span class="tile-plus">+</span>
            <div class="tile-copy-sm">From script to<br />call sheet in<br />one workspace.</div>
          </div>

          <div class="tile tile-cream">
            <span class="tile-plus">+</span>
            <div class="tile-copy">Own your<br />production.</div>
          </div>

          <div class="tile tile-glass">
            <div class="tile-script-meta">
              <strong>APHI STUDIO</strong>
              Breakdown, Storyboard, Stripboard &amp; Call Sheet.
            </div>
          </div>
        </div>
      </div>
    </aside>

    <!-- RIGHT: CLEAN USER-FRIENDLY AUTH FORM -->
    <main class="auth-stage">
      <header class="auth-topbar">
        <div class="brand-inline">
          <span class="brand-dot-tile">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8A2.5 2.5 0 0 1 17.5 16H9l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5v-8Z"/>
              <line x1="8" y1="8" x2="16" y2="8"/>
              <line x1="8" y1="11.5" x2="13.5" y2="11.5"/>
            </svg>
          </span>
          <span>Aphi Studio</span>
        </div>
      </header>

      <section class="auth-body">
        ${setupMissing ? `<div class="alert alert-warn"><strong>Setup Admin:</strong> Tambahkan secret <code>STUDIO_AUTH_PASS</code> di Cloudflare Pages lalu login menggunakan username <code>alfin</code>.</div>` : ''}
        ${errorMsg ? `<div class="alert alert-error">${escapeHtml(errorMsg)}</div>` : ''}
        ${successMsg ? `<div class="alert alert-ok">${escapeHtml(successMsg)}</div>` : ''}

        <!-- PANE 1: SIGN IN -->
        <div id="pane-login" class="${isReg ? 'hidden' : ''}">
          <div class="auth-head">
            <h1>Sign In</h1>
            <p>Masuk ke workspace produksi Anda.</p>
          </div>

          <form method="POST" action="/_studio_auth/login" autocomplete="on" onsubmit="setSubmitting(this, 'Memasuki Studio...')">
            <input type="hidden" name="next" value="${escapeHtml(nextPath)}" />

            <div class="field">
              <label for="login-username">Username</label>
              <input id="login-username" name="username" type="text" required autocomplete="username"
                autocapitalize="none" autocorrect="off" spellcheck="false"
                placeholder="Username" value="${escapeHtml(prefillUser)}" ${!isReg ? 'autofocus' : ''} />
            </div>

            <div class="field">
              <label for="login-password">Password</label>
              <input id="login-password" name="password" type="password" required autocomplete="current-password"
                class="has-toggle" placeholder="Password" />
              <button type="button" class="toggle-pw" onclick="togglePw('login-password', this)">Show</button>
            </div>

            <div class="row-opts">
              <label class="check-label">
                <input type="checkbox" name="remember" value="1" checked />
                <span>Ingat saya</span>
              </label>
            </div>

            <button type="submit" class="btn-primary" ${setupMissing ? 'disabled' : ''}>Log In</button>
          </form>

          <div class="divider">atau</div>

          <button type="button" class="btn-secondary-pill" onclick="setAuthTab('register')">
            Daftar Akun
          </button>
        </div>

        <!-- PANE 2: SIGN UP -->
        <div id="pane-register" class="${!isReg ? 'hidden' : ''}">
          <div class="auth-head">
            <h1>Sign Up</h1>
            <p>Buat akun baru untuk mulai berkarya.</p>
          </div>

          <form method="POST" action="/_studio_auth/register" autocomplete="off" onsubmit="return validateAndSubmitReg(this)">
            <div id="reg-client-err" class="alert alert-error hidden"></div>
            <div class="field">
              <label for="reg-code">Kode Verifikasi</label>
              <input id="reg-code" name="invite_code" type="text" required class="mono"
                autocapitalize="characters" autocorrect="off" spellcheck="false"
                oninput="formatInviteInput(this)"
                placeholder="APHI-XXXX-XXXX" value="${escapeHtml(prefillCode)}" ${isReg ? 'autofocus' : ''} />
            </div>

            <div class="form-grid-2">
              <div class="field">
                <label for="reg-name">Nama Lengkap</label>
                <input id="reg-name" name="display_name" type="text" required autocomplete="name"
                  placeholder="Nama Lengkap" value="${escapeHtml(prefillName)}" />
              </div>
              <div class="field">
                <label for="reg-username">Username</label>
                <input id="reg-username" name="username" type="text" required
                  autocapitalize="none" autocorrect="off" spellcheck="false"
                  oninput="this.value = this.value.toLowerCase().replace(/[^a-z0-9._-]/g, '')"
                  placeholder="Username" value="${escapeHtml(prefillUser)}" />
              </div>
            </div>

            <div class="form-grid-2">
              <div class="field">
                <label for="reg-password">Password</label>
                <input id="reg-password" name="password" type="password" required minlength="6"
                  class="has-toggle" placeholder="Min. 6 karakter" />
                <button type="button" class="toggle-pw" onclick="togglePw('reg-password', this)">Show</button>
              </div>
              <div class="field">
                <label for="reg-password2">Konfirmasi</label>
                <input id="reg-password2" name="password_confirm" type="password" required minlength="6"
                  placeholder="Ulangi password" />
              </div>
            </div>

            <button type="submit" class="btn-primary" ${setupMissing ? 'disabled' : ''}>Sign Up</button>
          </form>

          <div class="divider">atau</div>

          <button type="button" class="btn-secondary-pill" onclick="setAuthTab('login')">
            Log In
          </button>
        </div>
      </section>

      <footer class="auth-foot">
        <span>&copy; Aphi Studio Production</span>
      </footer>
    </main>
  </div>

  <script>
    function setAuthTab(tab) {
      var isReg = tab === 'register';
      document.getElementById('pane-login').classList.toggle('hidden', isReg);
      document.getElementById('pane-register').classList.toggle('hidden', !isReg);
      var focusId = isReg ? 'reg-code' : 'login-username';
      var el = document.getElementById(focusId);
      if (el) setTimeout(function () { el.focus(); }, 40);
    }
    function togglePw(id, btn) {
      var inp = document.getElementById(id);
      if (!inp) return;
      var isPw = inp.type === 'password';
      inp.type = isPw ? 'text' : 'password';
      btn.textContent = isPw ? 'Hide' : 'Show';
    }
    function setSubmitting(form, label) {
      var btn = form.querySelector('button[type="submit"]');
      if (btn) {
        btn.disabled = true;
        btn.textContent = label;
      }
    }
    function formatInviteInput(inp) {
      var raw = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (raw.startsWith('APHI') && raw.length > 4) {
        var rest = raw.slice(4, 12);
        inp.value = 'APHI-' + (rest.length > 4 ? rest.slice(0, 4) + '-' + rest.slice(4) : rest);
      } else {
        inp.value = inp.value.toUpperCase().trim();
      }
    }
    function validateAndSubmitReg(form) {
      var errBox = document.getElementById('reg-client-err');
      var u = document.getElementById('reg-username').value.trim();
      var p1 = document.getElementById('reg-password').value;
      var p2 = document.getElementById('reg-password2').value;
      var showErr = function (msg) {
        if (errBox) { errBox.textContent = msg; errBox.classList.remove('hidden'); }
        return false;
      };
      if (u.length < 3) return showErr('Username minimal 3 karakter.');
      if (p1.length < 6) return showErr('Password minimal 6 karakter.');
      if (p1 !== p2) return showErr('Konfirmasi password belum sama.');
      if (errBox) errBox.classList.add('hidden');
      setSubmitting(form, 'Memproses...');
      return true;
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
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin'
    }
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const isHttps = url.protocol === 'https:';

  let normalizedPath = url.pathname;
  try {
    normalizedPath = decodeURIComponent(url.pathname).toLowerCase();
  } catch {
    return jsonResponse({ error: 'Malformed URL path.' }, 400);
  }

  // Cross-Site Request Forgery (CSRF) Origin & Fetch Metadata guard on all mutating requests
  if (!isSameOriginRequest(request)) {
    return jsonResponse({ error: 'Forbidden cross-origin request.' }, 403);
  }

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
    if (await isRateLimited(request, env)) {
      return htmlResponse(
        renderAuthHtml({
          errorMsg: 'Terlalu banyak percobaan gagal. Silakan tunggu 10 menit sebelum mencoba kembali.'
        }),
        429
      );
    }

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
      await recordFailedAuthAttempt(request, env);
      return htmlResponse(
        renderAuthHtml({
          errorMsg: 'Username atau password salah. Silakan coba lagi.',
          nextPath,
          prefillUser: inputUser
        }),
        401
      );
    }

    await clearFailedAuthAttempts(request, env);

    const ttlSec = remember ? SESSION_LONG_SEC : SESSION_SHORT_SEC;
    const pwVer = await computePasswordVersion(authenticatedUser.password_hash);
    const token = await createSessionToken(
      { uid: authenticatedUser.id, role: authenticatedUser.role, impUid: null, pwVer, ttlSec },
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
    if (await isRateLimited(request, env)) {
      return htmlResponse(
        renderAuthHtml({
          mode: 'register',
          errorMsg: 'Terlalu banyak percobaan kode tidak valid. Silakan tunggu 10 menit.'
        }),
        429
      );
    }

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
    const configuredAdminUser = ((env.STUDIO_AUTH_USER && String(env.STUDIO_AUTH_USER).trim()) || DEFAULT_ADMIN_USER).toLowerCase();
    if (RESERVED_USERNAMES.has(username) || username === configuredAdminUser) {
      return failReg('Username tersebut tidak tersedia. Pilih username lain.', 400);
    }
    if (password.length < 6) return failReg('Password minimal 6 karakter.');
    if (password !== passwordConfirm) return failReg('Konfirmasi password tidak cocok.');

    const invite = await env.DB.prepare(
      'SELECT code, used_by, expires_at FROM invite_codes WHERE UPPER(code) = ?'
    ).bind(code).first();

    if (!invite) {
      await recordFailedAuthAttempt(request, env);
      return failReg('Kode verifikasi tidak valid atau tidak ditemukan.', 403);
    }
    if (invite.used_by) {
      await recordFailedAuthAttempt(request, env);
      return failReg('Kode verifikasi ini sudah pernah digunakan.', 403);
    }
    if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) {
      await recordFailedAuthAttempt(request, env);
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

    await clearFailedAuthAttempts(request, env);
    const pwVer = await computePasswordVersion(pwHash);
    const token = await createSessionToken(
      { uid: userId, role: 'member', impUid: null, pwVer, ttlSec: SESSION_LONG_SEC },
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

  if (normalizedPath.startsWith('/api/')) {
    if (!auth) return jsonResponse({ error: 'Unauthorized. Silakan login terlebih dahulu.' }, 401);
    if (normalizedPath.startsWith('/api/admin') && auth.user.role !== 'admin') {
      return jsonResponse({ error: 'Forbidden. Khusus Super Admin.' }, 403);
    }
    context.data.auth = auth;
    return context.next();
  }

  if (!auth) {
    const adminRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").first();
    const setupMissing = (adminRow?.cnt || 0) === 0 && !env.STUDIO_AUTH_PASS;
    const urlCode = (url.searchParams.get('code') || '').trim().toUpperCase().slice(0, 24);
    const requested = sanitizeNextPath(url.pathname);
    const tabMode = (url.searchParams.get('mode') === 'register' || !!urlCode) ? 'register' : 'login';
    return htmlResponse(renderAuthHtml({ mode: tabMode, setupMissing, nextPath: requested, prefillCode: urlCode }), 200);
  }

  const response = await context.next();
  const secured = new Response(response.body, response);
  secured.headers.set('X-Robots-Tag', 'noindex, nofollow');
  secured.headers.set('X-Content-Type-Options', 'nosniff');
  secured.headers.set('X-Frame-Options', 'DENY');
  secured.headers.set('Referrer-Policy', 'same-origin');
  const ct = secured.headers.get('Content-Type') || '';
  if (ct.includes('text/html')) {
    secured.headers.set('Cache-Control', 'private, no-store');
  }
  return secured;
}
