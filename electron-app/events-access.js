/**
 * Sign-in to the Events space without its sign-in page.
 *
 * The Events service has a route for this app only: POST /api/anmelden/vibemind with the service
 * key in the header X-VibeMind-Dienst. It answers with the normal session cookie (12 hours) of the
 * person set up on the service. The app asks in the main process and puts the cookie into the
 * space's own session (external-spaces.js), the same way as learning-access.js.
 *
 * The key is read in the main process only, from its own file (like learning-access.js), not from the
 * .env: everything in the environment also goes to the Python backend (startup-policy.js). The file is
 * EVENT_VIBEMIND_SCHLUESSEL_FILE, or %LOCALAPPDATA%\VibeMind\events\vibemind-schluessel; it holds the
 * key and nothing else. The key goes to the origin of EVENT_UI_URL and nowhere else, never over plain
 * http to another machine, and it is never logged. The request carries no Origin header: the service
 * refuses any call that comes from a web page.
 */
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');

const KEY_FILE_ENV = 'EVENT_VIBEMIND_SCHLUESSEL_FILE';
const KEY_MIN = 32;
const COOKIE = 'event_sitzung';
const PATH = '/api/anmelden/vibemind';
const TIMEOUT_MS = 5000;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

function keyFile(env = process.env) {
  const named = typeof env[KEY_FILE_ENV] === 'string' ? env[KEY_FILE_ENV].trim() : '';
  if (named) return named;
  return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'VibeMind', 'events', 'vibemind-schluessel') : '';
}

/** The key from its file (at least 32 characters, no spaces inside), or ''. */
function keyOf(env = process.env, readFile = (name) => fs.readFileSync(name, 'utf8')) {
  const file = keyFile(env);
  if (!file) return '';
  let key;
  try {
    key = String(readFile(file)).trim();
  } catch (_) {
    return '';
  }
  return key.length >= KEY_MIN && !/\s/.test(key) ? key : '';
}

/** The service origin the key may go to, or null (bad address, or http to another machine). */
function targetOf(spaceUrl) {
  let url;
  try {
    url = new URL(spaceUrl);
  } catch (_) {
    return null;
  }
  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:' && LOOPBACK.has(url.hostname)) return url;
  return null;
}

/** The value and lifetime of the session cookie from the Set-Cookie headers, or null. */
function readSessionCookie(setCookie) {
  const lines = Array.isArray(setCookie) ? setCookie : (typeof setCookie === 'string' ? [setCookie] : []);
  for (const line of lines) {
    const parts = String(line).split(';').map((part) => part.trim());
    const [name, ...rest] = parts[0].split('=');
    if (name !== COOKIE) continue;
    const value = rest.join('=');
    if (!value || !/^[A-Za-z0-9._\-]+$/.test(value)) return null;
    const maxAge = parts.slice(1).map((part) => /^max-age=(\d+)$/i.exec(part)).find(Boolean);
    return { value, maxAge: maxAge ? Number(maxAge[1]) : 12 * 3600 };
  }
  return null;
}

/** POST without body and without Origin; resolves { status, setCookie } or rejects. */
function postOnce(url, key, timeoutMs) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request({
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port || undefined,
      path: PATH,
      method: 'POST',
      headers: { 'X-VibeMind-Dienst': key, 'Content-Length': '0', Accept: 'application/json' },
      timeout: timeoutMs,
    }, (res) => {
      res.resume(); // the body (who is signed in) is not needed here
      res.on('end', () => resolve({ status: res.statusCode, setCookie: res.headers['set-cookie'] }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

/**
 * The cookie for Electron's `session.cookies.set`, or null. Never throws and never logs the key or the
 * cookie: without it the Events page shows its own sign-in page, as before.
 */
async function eventsAccessCookie(spaceUrl, env = process.env, deps = {}) {
  const key = keyOf(env, deps.readFile);
  const url = targetOf(spaceUrl);
  if (!key || !url) return null;
  const post = deps.post || postOnce;
  const now = deps.now || Date.now;
  try {
    const answer = await post(url, key, deps.timeoutMs || TIMEOUT_MS);
    if (!answer || answer.status !== 200) return null;
    const cookie = readSessionCookie(answer.setCookie);
    if (!cookie) return null;
    return {
      url: `${url.origin}/`,
      name: COOKIE,
      value: cookie.value,
      path: '/',
      httpOnly: true,
      secure: url.protocol === 'https:',
      sameSite: 'lax',
      expirationDate: Math.floor(now() / 1000) + cookie.maxAge,
    };
  } catch (_) {
    return null;
  }
}

module.exports = { KEY_FILE_ENV, KEY_MIN, COOKIE, PATH, keyFile, keyOf, targetOf, readSessionCookie, eventsAccessCookie };
