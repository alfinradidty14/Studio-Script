const COOKIE_NAME = 'aphi_studio_session';
const DEFAULT_USER = 'alfin';
const SESSION_SHORT_SEC = 60 * 60 * 12; // 12 hours
const SESSION_LONG_SEC = 60 * 60 * 24 * 30; // 30 days

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function sha256Bytes(text) {
  const data = new TextEncoder().encode(String(text || ''));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

async function timingSafeEqualStr(a, b) {
  const [ha, hb] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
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

function parseCookies(cookieHeader) {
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

function getSigningSecret(env) {
  if (env.STUDIO_AUTH_SECRET && String(env.STUDIO_AUTH_SECRET).trim()) {
    return String(env.STUDIO_AUTH_SECRET).trim();
  }
  return `aphi-studio-fallback-hmac::${String(env.STUDIO_AUTH_PASS || '')}`;
}

async function createSessionToken(username, ttlSec, env) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const cleanUser = encodeURIComponent(username);
  const payload = `${cleanUser}.${exp}`;
  const sig = await hmacSign(getSigningSecret(env), payload);
  return `${payload}.${sig}`;
}

async function verifySessionToken(token, expectedUser, env) {
  if (!token || !env.STUDIO_AUTH_PASS) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [encUser, expStr, sig] = parts;
  const exp = parseInt(expStr, 10);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;

  let user = '';
  try {
    user = decodeURIComponent(encUser);
  } catch {
    return false;
  }
  const userMatches = await timingSafeEqualStr(user.toLowerCase(), expectedUser.toLowerCase());
  if (!userMatches) return false;

  const expectedSig = await hmacSign(getSigningSecret(env), `${encUser}.${expStr}`);
  return timingSafeEqualStr(sig, expectedSig);
}

function sanitizeNextPath(rawNext) {
  if (!rawNext || typeof rawNext !== 'string') return '/';
  if (!rawNext.startsWith('/') || rawNext.startsWith('//') || rawNext.startsWith('/_studio_auth')) {
    return '/';
  }
  return rawNext;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildCookieHeader(value, maxAgeSec, isHttps) {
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

function renderLoginHtml({ errorMsg = '', setupMissing = false, nextPath = '/', prefillUser = '' }) {
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Sign In — Aphi Studio Project</title>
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
    html, body { height: 100%; }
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
      padding: 24px 16px;
      -webkit-font-smoothing: antialiased;
    }
    .shell {
      width: 100%;
      max-width: 404px;
    }
    .brand {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 12px;
      margin-bottom: 24px;
    }
    .brand-tile {
      width: 42px;
      height: 42px;
      border-radius: 10px;
      background: var(--crimson);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #fff;
      box-shadow: 0 10px 28px rgba(240, 45, 94, 0.35);
      flex-shrink: 0;
    }
    .brand-text h1 {
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.01em;
      color: #fff;
      line-height: 1.2;
    }
    .brand-text p {
      font-size: 11.5px;
      color: var(--muted);
      margin-top: 2px;
    }
    .card {
      background: var(--panel);
      border: 1px solid var(--panel-border);
      border-radius: 14px;
      padding: 28px 26px 24px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    .card-head {
      margin-bottom: 20px;
    }
    .card-head h2 {
      font-size: 18px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #fff;
    }
    .card-head p {
      font-size: 12.5px;
      color: var(--muted);
      margin-top: 4px;
      line-height: 1.5;
    }
    .alert {
      border-radius: 9px;
      padding: 10px 12px;
      font-size: 12px;
      line-height: 1.45;
      margin-bottom: 16px;
    }
    .alert-error {
      background: rgba(240, 45, 94, 0.13);
      border: 1px solid rgba(240, 45, 94, 0.4);
      color: #fda4af;
    }
    .alert-warn {
      background: rgba(245, 158, 11, 0.13);
      border: 1px solid rgba(245, 158, 11, 0.4);
      color: #fcd34d;
    }
    .alert code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      background: rgba(0, 0, 0, 0.35);
      padding: 1px 5px;
      border-radius: 4px;
      color: #fff;
    }
    .field {
      margin-bottom: 14px;
    }
    .field label {
      display: block;
      font-size: 11.5px;
      font-weight: 600;
      color: #cbd5e1;
      margin-bottom: 6px;
    }
    .input-wrap {
      position: relative;
    }
    .field input[type="text"],
    .field input[type="password"] {
      width: 100%;
      height: 42px;
      padding: 0 13px;
      border-radius: 9px;
      border: 1px solid var(--input-border);
      background: var(--input-bg);
      color: #fff;
      font-size: 13.5px;
      outline: none;
      transition: border-color 0.15s, box-shadow 0.15s;
    }
    .field input[type="password"] {
      padding-right: 44px;
    }
    .field input:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px rgba(67, 97, 238, 0.22);
    }
    .toggle-pw {
      position: absolute;
      right: 10px;
      top: 50%;
      transform: translateY(-50%);
      background: none;
      border: none;
      color: var(--muted);
      cursor: pointer;
      font-size: 11px;
      font-weight: 600;
      padding: 4px 6px;
      border-radius: 5px;
    }
    .toggle-pw:hover { color: #fff; }
    .row-opts {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin: 4px 0 18px;
      font-size: 12px;
      color: var(--muted);
    }
    .check-label {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      cursor: pointer;
      user-select: none;
    }
    .check-label input {
      accent-color: var(--accent);
      width: 14px;
      height: 14px;
    }
    .btn-submit {
      width: 100%;
      height: 43px;
      border: none;
      border-radius: 9px;
      background: var(--accent);
      color: #fff;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s, transform 0.08s;
      box-shadow: 0 10px 24px rgba(67, 97, 238, 0.3);
    }
    .btn-submit:hover { background: var(--accent-hover); }
    .btn-submit:active { transform: translateY(1px); }
    .btn-submit:disabled { opacity: 0.5; cursor: not-allowed; }
    .foot {
      text-align: center;
      margin-top: 18px;
      font-size: 11px;
      color: #64748b;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 10.5px;
      color: #94a3b8;
      margin-top: 10px;
    }
    .dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: #10b981;
    }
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
        <p>studio.aphistudio.my.id • Private Command Control</p>
      </div>
    </div>

    <section class="card">
      <div class="card-head">
        <h2>Sign in to Studio Workspace</h2>
        <p>Masukkan kredensial produksi untuk membuka Screenplay, Breakdown, dan Call Sheet.</p>
      </div>

      ${setupMissing ? `<div class="alert alert-warn"><strong>Setup belum lengkap:</strong> Secret <code>STUDIO_AUTH_PASS</code> belum ditambahkan di Cloudflare Pages (<em>Settings → Variables and Secrets</em>). Akses dikunci otomatis demi keamanan.</div>` : ''}
      ${errorMsg ? `<div class="alert alert-error">${escapeHtml(errorMsg)}</div>` : ''}

      <form method="POST" action="/_studio_auth/login" autocomplete="on">
        <input type="hidden" name="next" value="${escapeHtml(nextPath)}" />

        <div class="field">
          <label for="username">Username</label>
          <input id="username" name="username" type="text" required autocomplete="username"
            placeholder="alfin" value="${escapeHtml(prefillUser)}" autofocus />
        </div>

        <div class="field">
          <label for="password">Password</label>
          <div class="input-wrap">
            <input id="password" name="password" type="password" required autocomplete="current-password" placeholder="••••••••••••" />
            <button type="button" class="toggle-pw" id="toggle-pw-btn" aria-label="Tampilkan password">Show</button>
          </div>
        </div>

        <div class="row-opts">
          <label class="check-label">
            <input type="checkbox" name="remember" value="1" checked />
            <span>Tetap masuk (30 hari)</span>
          </label>
          <span>Server-Side Protected</span>
        </div>

        <button type="submit" class="btn-submit" ${setupMissing ? 'disabled' : ''}>Masuk ke Studio</button>
      </form>
    </section>

    <div class="foot">
      <div>&copy; Aphi Studio Production • Film, TVC &amp; Commercial Hub</div>
      <div class="badge"><span class="dot"></span> Protected by Cloudflare Edge Auth</div>
    </div>
  </main>

  <script>
    (function () {
      var btn = document.getElementById('toggle-pw-btn');
      var inp = document.getElementById('password');
      if (btn && inp) {
        btn.addEventListener('click', function () {
          var isPw = inp.type === 'password';
          inp.type = isPw ? 'text' : 'password';
          btn.textContent = isPw ? 'Hide' : 'Show';
        });
      }
    })();
  </script>
</body>
</html>`;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const isHttps = url.protocol === 'https:';
  const expectedUser = (env.STUDIO_AUTH_USER && String(env.STUDIO_AUTH_USER).trim()) || DEFAULT_USER;
  const expectedPass = env.STUDIO_AUTH_PASS ? String(env.STUDIO_AUTH_PASS) : '';

  // Logout endpoint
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

  // Login submission endpoint
  if (url.pathname === '/_studio_auth/login' && request.method === 'POST') {
    let formData;
    try {
      formData = await request.formData();
    } catch {
      return new Response(renderLoginHtml({ errorMsg: 'Permintaan tidak valid.' }), {
        status: 400,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store, private',
          'X-Robots-Tag': 'noindex, nofollow'
        }
      });
    }

    const inputUser = String(formData.get('username') || '').trim();
    const inputPass = String(formData.get('password') || '');
    const remember = String(formData.get('remember') || '') === '1';
    const nextPath = sanitizeNextPath(String(formData.get('next') || '/'));

    if (!expectedPass) {
      return new Response(
        renderLoginHtml({ setupMissing: true, nextPath, prefillUser: inputUser }),
        {
          status: 503,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store, private',
            'X-Robots-Tag': 'noindex, nofollow'
          }
        }
      );
    }

    const [userOk, passOk] = await Promise.all([
      timingSafeEqualStr(inputUser.toLowerCase(), expectedUser.toLowerCase()),
      timingSafeEqualStr(inputPass, expectedPass)
    ]);

    if (!userOk || !passOk) {
      return new Response(
        renderLoginHtml({
          errorMsg: 'Username atau password salah. Silakan periksa kembali.',
          nextPath,
          prefillUser: inputUser
        }),
        {
          status: 401,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store, private',
            'X-Robots-Tag': 'noindex, nofollow'
          }
        }
      );
    }

    const ttlSec = remember ? SESSION_LONG_SEC : SESSION_SHORT_SEC;
    const token = await createSessionToken(expectedUser, ttlSec, env);
    return new Response(null, {
      status: 303,
      headers: {
        Location: nextPath,
        'Set-Cookie': buildCookieHeader(token, ttlSec, isHttps),
        'Cache-Control': 'no-store, private'
      }
    });
  }

  // Check active session cookie for every protected route
  const cookies = parseCookies(request.headers.get('Cookie') || '');
  const isAuthenticated = await verifySessionToken(cookies[COOKIE_NAME], expectedUser, env);

  if (!isAuthenticated) {
    const requested = sanitizeNextPath(url.pathname + url.search);
    return new Response(
      renderLoginHtml({
        setupMissing: !expectedPass,
        nextPath: requested
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store, private',
          'X-Robots-Tag': 'noindex, nofollow'
        }
      }
    );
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
