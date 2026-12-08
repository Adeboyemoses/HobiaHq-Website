/**
 * Admin sign-in: invite-only email codes and cookie sessions, in D1.
 * Runs in Cloudflare Workers: Web Crypto only, no Node APIs.
 *
 * Times are milliseconds since the epoch (Date.now()).
 *
 *   login_codes  one live code per email: SHA-256(email:code), 10 minutes,
 *                5 attempts, deleted when used
 *   sessions     SHA-256 of a 32-byte random token, 7 days, cookie on /api/admin
 */
import { sendMail, emailShell } from './mail.js';

export const COOKIE = 'hobia_admin';
export const SESSION_TTL_S = 604800; // 7 days
const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const normaliseEmail = (email) => String(email || '').trim().toLowerCase();

/* ------------------------------------------------------------------ */
/* Crypto helpers                                                      */
/* ------------------------------------------------------------------ */

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return hex(new Uint8Array(digest));
}

/* Constant-time string comparison (time depends only on the length). */
export function safeEqual(a, b) {
  a = String(a);
  b = String(b);
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/* Six digits, uniform: rejection sampling avoids modulo bias. */
export function generateCode() {
  const limit = Math.floor(0x100000000 / 1e6) * 1e6;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return String(buf[0] % 1e6).padStart(6, '0');
  }
}

function randomToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

const codeHash = (email, code) => sha256Hex(`${email}:${code}`);

/* ------------------------------------------------------------------ */
/* Seed editors                                                        */
/* ------------------------------------------------------------------ */

/**
 * Seeds ADMIN_EMAILS as admins, but only into an empty editors table, so
 * the first sign-in works on a fresh database and a removed admin is never
 * added back. Called from the login path only.
 */
export async function ensureSeedEditors(env) {
  if (await env.DB.prepare('SELECT 1 AS x FROM editors LIMIT 1').first()) return;
  const list = String(env.ADMIN_EMAILS || '');
  const emails = [...new Set(list.split(',').map(normaliseEmail).filter((e) => EMAIL.test(e)))];
  if (!emails.length) return;
  const now = Date.now();
  await env.DB.batch(emails.map((email) => env.DB
    .prepare("INSERT OR IGNORE INTO editors (email, name, role, created_at) VALUES (?, ?, 'admin', ?)")
    .bind(email, email.split('@')[0], now)));
}

/* ------------------------------------------------------------------ */
/* Codes                                                               */
/* ------------------------------------------------------------------ */

const HOUR_MS = 3600 * 1000;
export const ISSUE_PER_HOUR = 5;

/* Rate-limit keys carry a hash of the address, never the address itself. */
const emailKey = async (kind, email) => `${kind}:${await sha256Hex(`email:${email}`)}`;

/**
 * Sends a code to a listed editor. Every address, listed or not, first
 * passes the same per-address limit (5 an hour) and the same lookup; an
 * unlisted address then gets nothing sent and no code written. It resolves
 * the same way either way; callers must answer identically.
 *
 * A new request never restores spent attempts: while a code is unexpired
 * its attempt count carries over to the replacement, and once 5 attempts
 * are used no new code is issued until it expires.
 */
export async function requestLoginCode(env, email, ip) {
  email = normaliseEmail(email);
  if (!EMAIL.test(email)) return;

  await ensureSeedEditors(env);
  const allowed = await rateLimit(env, await emailKey('issue', email), ISSUE_PER_HOUR, HOUR_MS);
  const editor = await env.DB.prepare('SELECT email FROM editors WHERE email = ?').bind(email).first();
  const code = generateCode();
  const hash = await codeHash(email, code);
  if (!editor || !allowed) return;

  const now = Date.now();
  // Accepted tradeoffs, and the real lockout bound:
  // - The per-address 'issue:' counter above counts EVERY request for the
  //   address, including ones that send nothing (over the limit, or a live
  //   code with no attempts left). So anyone who passes Turnstile and the
  //   per-IP 'login:' limit can spend the 5 requests and block new codes for
  //   the rest of that fixed one-hour window, and repeat it every window: the
  //   address stays locked out for as long as they keep doing it (up to about
  //   an hour per cycle). Recovery: README, "If an editor is locked out of sign-in".
  // - verify is not behind Turnstile, so anyone can burn a live code with 5
  //   wrong guesses; no new code is issued until it expires (10 minutes), and
  //   requests made meanwhile still use up the hourly issue counter.
  const issued = await env.DB.prepare(
    `INSERT INTO login_codes (email, code_hash, expires_at, attempts) VALUES (?1, ?2, ?3, 0)
     ON CONFLICT(email) DO UPDATE SET
       code_hash = excluded.code_hash,
       expires_at = excluded.expires_at,
       attempts = CASE WHEN login_codes.expires_at <= ?4 THEN 0 ELSE login_codes.attempts END
     WHERE login_codes.expires_at <= ?4 OR login_codes.attempts < ?5
     RETURNING email`
  ).bind(email, hash, now + CODE_TTL_MS, now, MAX_ATTEMPTS).first();
  if (!issued) return; // a live code has used all its attempts

  if (env.ENVIRONMENT === 'dev') console.log(`[dev] login code for ${email}: ${code}`);

  const sent = await sendMail(env, {
    to: email,
    subject: `Your Hobia sign-in code: ${code}`,
    html: emailShell(
      'Your sign-in code',
      `<p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#04151D">
         Enter this code to sign in to the Hobia Insights admin.
       </p>
       <p style="margin:0 0 18px;font-size:30px;font-weight:700;letter-spacing:.2em;color:#04151D">${code}</p>
       <p style="margin:0;font-size:13px;line-height:1.6;color:#4F6065">
         It expires in 10 minutes. If you did not ask for it, ignore this email.
       </p>`
    ),
    text:
      `Your Hobia sign-in code is ${code}\n\n` +
      'It expires in 10 minutes. If you did not ask for it, ignore this email.'
  });
  if (!sent) console.error('login code mail not sent', ip || '');
}

/**
 * Listed and unlisted addresses, right or wrong codes, all issue the same
 * statements up to the comparison: one conditional UPDATE. Dead or expired
 * rows are left to be overwritten by the next issue.
 *
 * There is deliberately no per-address verify limit: one would let anyone
 * lock an editor out with a few unchallenged requests. Guessing is bounded
 * by issuance (5 an hour, behind Turnstile) times 5 cumulative attempts per
 * code, plus the per-IP limit in verify.js.
 */
export async function verifyLoginCode(env, email, code) {
  email = normaliseEmail(email);
  code = String(code || '').trim();
  const now = Date.now();

  const candidate = await codeHash(email, code);

  // Count the attempt before comparing, atomically, so parallel guesses
  // cannot exceed the limit.
  const row = await env.DB.prepare(
    `UPDATE login_codes SET attempts = attempts + 1
     WHERE email = ? AND attempts < ? AND expires_at > ?
     RETURNING code_hash`
  ).bind(email, MAX_ATTEMPTS, now).first();

  if (!row || !/^\d{6}$/.test(code) || !safeEqual(candidate, row.code_hash)) {
    return { ok: false };
  }

  // Single use: only the request that deletes the row wins.
  const used = await env.DB.prepare('DELETE FROM login_codes WHERE email = ? AND code_hash = ?')
    .bind(email, row.code_hash).run();
  if (used.meta.changes !== 1) return { ok: false };

  const token = randomToken();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (token_hash, email, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256Hex(token), email, now + SESSION_TTL_S * 1000)
  ]);
  return { ok: true, token };
}

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */

function tokenFrom(request) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) {
      const value = part.slice(i + 1).trim();
      return /^[0-9a-f]{64}$/.test(value) ? value : null;
    }
  }
  return null;
}

export async function getSession(env, request) {
  const token = tokenFrom(request);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT e.email, e.name, e.role FROM sessions s JOIN editors e ON e.email = s.email
     WHERE s.token_hash = ? AND s.expires_at > ?`
  ).bind(await sha256Hex(token), Date.now()).first();
  return row ? { email: row.email, name: row.name, role: row.role } : null;
}

export async function destroySession(env, request) {
  const token = tokenFrom(request);
  if (!token) return;
  await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
}

export function sessionCookie(token) {
  const attrs = 'HttpOnly; Secure; SameSite=Strict; Path=/api/admin';
  return token
    ? `${COOKIE}=${token}; ${attrs}; Max-Age=${SESSION_TTL_S}`
    : `${COOKIE}=; ${attrs}; Max-Age=0`;
}

/* ------------------------------------------------------------------ */
/* Rate limit                                                          */
/* ------------------------------------------------------------------ */

/* Fixed window counter in D1. True while the key is within `max` per window. */
export async function rateLimit(env, key, max, windowMs) {
  const now = Date.now();
  const count = await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN reset_at <= ?3 THEN 1 ELSE count + 1 END,
       reset_at = CASE WHEN reset_at <= ?3 THEN ?2 ELSE reset_at END
     RETURNING count`
  ).bind(key, now + windowMs, now).first('count');
  return count <= max;
}
