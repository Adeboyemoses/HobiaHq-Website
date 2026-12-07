/**
 * Admin sign-in: invite-only email codes and cookie sessions, in D1.
 * Runs in Cloudflare Workers: Web Crypto only, no Node APIs.
 *
 * Times are milliseconds since the epoch (Date.now()).
 *
 *   login_codes  one live code per email: SHA-256(email:code), 10 minutes,
 *                5 attempts, deleted when used
 *   sessions     SHA-256 of a 32-byte random token, 7 days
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

// Remembers which (database, ADMIN_EMAILS) pairs this isolate has seeded.
const seeded = new WeakMap();

export async function ensureSeedEditors(env) {
  const list = String(env.ADMIN_EMAILS || '');
  if (!env.DB || seeded.get(env.DB) === list) return;
  const emails = [...new Set(list.split(',').map(normaliseEmail).filter((e) => EMAIL.test(e)))];
  if (emails.length) {
    const now = Date.now();
    await env.DB.batch(emails.map((email) => env.DB
      .prepare("INSERT OR IGNORE INTO editors (email, name, role, created_at) VALUES (?, ?, 'admin', ?)")
      .bind(email, email.split('@')[0], now)));
  }
  seeded.set(env.DB, list);
}

/* ------------------------------------------------------------------ */
/* Codes                                                               */
/* ------------------------------------------------------------------ */

/**
 * Sends a code to a listed editor. For any other address it does the same
 * lookup and hashing, then sends nothing and writes nothing. It resolves
 * the same way either way; callers must answer identically.
 */
export async function requestLoginCode(env, email, ip) {
  email = normaliseEmail(email);
  if (!EMAIL.test(email)) return;

  const editor = await env.DB.prepare('SELECT email FROM editors WHERE email = ?').bind(email).first();
  const code = generateCode();
  const hash = await codeHash(email, code);
  if (!editor) return;

  await env.DB.prepare(
    `INSERT INTO login_codes (email, code_hash, expires_at, attempts) VALUES (?, ?, ?, 0)
     ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash,
       expires_at = excluded.expires_at, attempts = 0`
  ).bind(email, hash, Date.now() + CODE_TTL_MS).run();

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

export async function verifyLoginCode(env, email, code) {
  email = normaliseEmail(email);
  code = String(code || '').trim();
  const now = Date.now();

  // Count the attempt before comparing, atomically, so parallel guesses
  // cannot exceed the limit.
  const row = await env.DB.prepare(
    `UPDATE login_codes SET attempts = attempts + 1
     WHERE email = ? AND attempts < ? AND expires_at > ?
     RETURNING code_hash`
  ).bind(email, MAX_ATTEMPTS, now).first();

  if (!row) {
    // Expired or used up: clear it so a dead code never lingers.
    await env.DB.prepare('DELETE FROM login_codes WHERE email = ? AND (expires_at <= ? OR attempts >= ?)')
      .bind(email, now, MAX_ATTEMPTS).run();
    return { ok: false };
  }
  if (!/^\d{6}$/.test(code) || !safeEqual(await codeHash(email, code), row.code_hash)) {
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
  const attrs = 'HttpOnly; Secure; SameSite=Strict; Path=/';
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
