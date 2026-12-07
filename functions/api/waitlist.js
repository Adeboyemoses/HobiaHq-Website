/**
 * Cloudflare Pages Function - /api/waitlist
 *
 * Handles every form on hobiahq.com (contact and careers). The address
 * and the bindings are unchanged from the 2026 waitlist, so nothing in
 * the Cloudflare dashboard needs to be set up again.
 *
 * POST  { email, role, name, message, source }   send a message
 * GET   ?check=1                  binding health check (booleans only)
 *
 * Bindings (Pages > Settings > Functions). All optional; the visitor
 * facing form never breaks when one is missing.
 *
 *   WAITLIST_KV        KV namespace. Stores waitlist:<iso-ts>:<email>
 *   WAITLIST_WEBHOOK   Secret. Any URL that accepts a JSON POST.
 *
 *   ZEPTO_TOKEN        Secret. ZeptoMail Send Mail token. Paste the raw
 *                      key or the whole "Zoho-enczapikey ..." string,
 *                      either is accepted.
 *   MAIL_FROM          Verified sender, e.g. noreply@hobiahq.com
 *   MAIL_TO            Where the internal alert lands, e.g. earl@hobiahq.com
 *   MAIL_FROM_NAME     Optional display name. Defaults to "Hobia Technologies".
 *   ZEPTO_HOST         Optional. api.zeptomail.com (default),
 *                      api.zeptomail.eu, or api.zeptomail.in - must match
 *                      the data centre your Zoho account lives in.
 *   MAIL_CONFIRM       Optional. Set to "off" to skip the confirmation
 *                      email to the person signing up.
 */

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store'
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ROLES = ['investor', 'partner', 'press', 'careers', 'operator', 'engineer', 'other'];
const ROLE_LABEL = {
  investor: 'Investor or funder',
  partner: 'Partner',
  press: 'Press',
  careers: 'Wants to work at Hobia',
  operator: 'Business owner',
  engineer: 'Engineer',
  other: 'Other'
};

/* ------------------------------------------------------------------ */
/* POST - join the waitlist                                            */
/* ------------------------------------------------------------------ */

export async function onRequestPost(context) {
  const { request, env, waitUntil } = context;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'invalid_json' }, 400);
  }

  // ── 1. Origin ──────────────────────────────────────────────
  const origin = request.headers.get('origin');
  const expected = env.ALLOWED_ORIGIN || new URL(request.url).origin;
  if (origin && origin !== expected) {
    return json({ ok: false, error: 'bad_origin' }, 403);
  }

  // ── 2. Honeypot ────────────────────────────────────────────
  // A field people never see. Answer 200 so the bot logs a success and moves on.
  if (String(body.cr_reference || '').trim() !== '') {
    return json({ ok: true, queued: true });
  }

  // ── 3. Timing ──────────────────────────────────────────────
  const loadedAt = Number(body.loaded_at || 0);
  const elapsed = loadedAt > 0 ? Date.now() - loadedAt : null;
  if (elapsed !== null && (elapsed < 2000 || elapsed > 86400000)) {
    return json({ ok: true, queued: true });
  }


  const email = String(body.email || '').trim().toLowerCase().slice(0, 254);
  const role = ROLES.includes(body.role) ? body.role : 'other';
  const name = String(body.name || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
  const message = String(body.message || '').trim().slice(0, 4000);

  // ── Link stuffing ──────────────────────────────────────────
  // Real enquiries rarely carry more than a link or two. Answer 200 and drop it.
  if ((message.match(/https?:\/\//gi) || []).length > 2 || /https?:\/\//i.test(name)) {
    return json({ ok: true, queued: true });
  }

  if (!EMAIL.test(email)) {
    return json({ ok: false, error: 'invalid_email' }, 400);
  }

  // ── Turnstile, when configured ─────────────────────────────
  if (env.TURNSTILE_SECRET) {
    const token = String(body['cf-turnstile-response'] || '');
    if (!token) return json({ ok: false, error: 'challenge_required' }, 400);
    const form = new FormData();
    form.append('secret', env.TURNSTILE_SECRET);
    form.append('response', token);
    const cfip = request.headers.get('cf-connecting-ip');
    if (cfip) form.append('remoteip', cfip);
    let outcome = { success: false };
    try {
      const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',
        { method: 'POST', body: form });
      outcome = await res.json();
    } catch (err) {
      // Fail closed. Letting everything through whenever Cloudflare is unreachable would
      // let a bot turn that outage into an open door.
      console.error('turnstile unreachable', err);
      return json({ ok: false, error: 'challenge_unavailable' }, 503);
    }
    if (!outcome.success) {
      console.warn('turnstile rejected', outcome['error-codes']);
      return json({ ok: false, error: 'challenge_failed' }, 403);
    }
  }

  // ── Rate limit, per IP per hour ────────────────────────────
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const max = Number(env.RATE_MAX || 5);
  if (env.WAITLIST_KV && ip !== 'unknown') {
    const rlKey = `rl:${ip}`;
    try {
      const seen = Number((await env.WAITLIST_KV.get(rlKey)) || 0);
      if (seen >= max) return json({ ok: false, error: 'rate_limited' }, 429);
      await env.WAITLIST_KV.put(rlKey, String(seen + 1), { expirationTtl: 3600 });
    } catch (err) {
      console.error('rate limit check failed', err);
    }
  }

  // ── Same address, no message, already seen? Say yes, send nothing twice ──
  // A written message always goes through, so a second enquiry is never lost.
  if (env.WAITLIST_KV && !message) {
    try {
      const dupeKey = `seen:${email}`;
      if (await env.WAITLIST_KV.get(dupeKey)) {
        return json({ ok: true, queued: true, duplicate: true });
      }
      await env.WAITLIST_KV.put(dupeKey, '1', { expirationTtl: 60 * 60 * 24 * 365 });
    } catch (err) {
      console.error('duplicate check failed', err);
    }
  }

  const record = {
    email,
    name,
    role,
    message,
    source: String(body.source || 'hobiahq.com').slice(0, 64),
    country: request.headers.get('cf-ipcountry') || null,
    ts: new Date().toISOString()
  };

  // Storage is fast and worth awaiting, so a 200 means it was written.
  if (env.WAITLIST_KV) {
    try {
      await env.WAITLIST_KV.put(
        `waitlist:${record.ts}:${email}`,
        JSON.stringify(record)
      );
    } catch (err) {
      console.error('kv put failed', err);
    }
  }

  // Notifications run after the response. The visitor never waits on SMTP.
  const after = Promise.allSettled([
    postWebhook(env, record),
    sendInternalAlert(env, record),
    sendConfirmation(env, record)
  ]);

  if (typeof waitUntil === 'function') waitUntil(after);
  else await after;

  return json({ ok: true, queued: true });
}

/* ------------------------------------------------------------------ */
/* Notification sinks                                                  */
/* ------------------------------------------------------------------ */

async function postWebhook(env, record) {
  if (!env.WAITLIST_WEBHOOK) return;
  await fetch(env.WAITLIST_WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: `New message on hobiahq.com: ${record.email} (${record.role})`,
      record
    })
  });
}

async function sendInternalAlert(env, record) {
  if (!mailReady(env) || !env.MAIL_TO) return;

  const label = ROLE_LABEL[record.role] || record.role;
  const rows = [
    ['Name', record.name || 'not given'],
    ['Email', record.email],
    ['Writing as', label],
    ['Country', record.country || 'unknown'],
    ['Source', record.source],
    ['Time (UTC)', record.ts]
  ];

  const html = shell(
    'New message from the website',
    `<p style="margin:0 0 20px;font-size:15px;color:#4F6065">
       Someone wrote to Hobia through hobiahq.com.
     </p>
     ${record.message ? `<p style="margin:0 0 22px;padding:14px 16px;background:#F3F6F5;border-left:3px solid #0B6E55;font-size:15px;line-height:1.55;color:#04151D;white-space:pre-wrap">${esc(record.message)}</p>` : ''}
     <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:14px">
       ${rows.map(([k, v]) => `
       <tr>
         <td style="padding:9px 0;color:#4F6065;width:110px;border-bottom:1px solid #eef1f0">${esc(k)}</td>
         <td style="padding:9px 0;color:#04151D;font-weight:600;border-bottom:1px solid #eef1f0">${esc(v)}</td>
       </tr>`).join('')}
     </table>
     <p style="margin:24px 0 0;font-size:13px;color:#4F6065">
       Reply straight to this message to reach them.
     </p>`
  );

  await zepto(env, {
    to: env.MAIL_TO,
    subject: `Website: ${record.name || record.email} (${label})`,
    html,
    text:
      `New message on hobiahq.com\n\n` +
      rows.map(([k, v]) => `${k}: ${v}`).join('\n') +
      (record.message ? `\n\nMessage:\n${record.message}` : ''),
    replyTo: record.email
  });
}

async function sendConfirmation(env, record) {
  if (!mailReady(env)) return;
  if (String(env.MAIL_CONFIRM || '').toLowerCase() === 'off') return;

  const html = shell(
    'Thank you for writing to Hobia',
    `<p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#04151D">
       Thanks for getting in touch. Your message is with us.
     </p>
     <p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#04151D">
       We read every message ourselves. Someone from our team will reply,
       usually within a couple of working days.
     </p>
     <p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#04151D">
       If you run a shop or a restaurant, our product Phaneum has its own
       team and its own site: <a href="https://phaneum.com/" style="color:#0B6E55">phaneum.com</a>.
     </p>
     <p style="margin:0;font-size:15px;line-height:1.6;color:#04151D">
       The Hobia team
     </p>`
  );

  await zepto(env, {
    to: record.email,
    subject: 'Thank you for writing to Hobia',
    html,
    text:
      'Thanks for getting in touch. Your message is with us.\n\n' +
      'We read every message ourselves. Someone from our team will reply, ' +
      'usually within a couple of working days.\n\n' +
      'If you run a shop or a restaurant, our product Phaneum has its own team ' +
      'and its own site: https://phaneum.com/\n\n' +
      'The Hobia team\nhobiahq.com'
  });
}

/* ------------------------------------------------------------------ */
/* ZeptoMail transport                                                 */
/* ------------------------------------------------------------------ */

function mailReady(env) {
  return Boolean(env.ZEPTO_TOKEN && env.MAIL_FROM);
}

async function zepto(env, { to, subject, html, text, replyTo }) {
  const host = env.ZEPTO_HOST || 'api.zeptomail.com';
  const raw = String(env.ZEPTO_TOKEN).trim();
  const auth = raw.startsWith('Zoho-enczapikey') ? raw : `Zoho-enczapikey ${raw}`;

  const payload = {
    from: {
      address: env.MAIL_FROM,
      name: env.MAIL_FROM_NAME || 'Hobia'
    },
    to: [{ email_address: { address: to } }],
    subject,
    htmlbody: html,
    textbody: text
  };

  if (replyTo) payload.reply_to = [{ address: replyTo }];

  const res = await fetch(`https://${host}/v1.1/email`, {
    method: 'POST',
    headers: {
      Authorization: auth,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    // Surfaces in `wrangler pages deployment tail`.
    console.error('zeptomail', res.status, await res.text().catch(() => ''));
  }
  return res.ok;
}

/* Shared email chrome. Table based, inline styles, no external assets. */
function shell(heading, inner) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#F3F6F5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3F6F5;padding:32px 16px">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:4px;overflow:hidden;border:1px solid #D3DCDA;font-family:Arial,Helvetica,sans-serif">
    <tr><td style="background:#04151D;padding:22px 28px">
      <span style="color:#F3F6F5;font-size:19px;font-weight:700;letter-spacing:-.03em">Hobia</span>
    </td></tr>
    <tr><td style="padding:30px 28px">
      <h1 style="margin:0 0 18px;font-size:21px;line-height:1.25;color:#04151D;letter-spacing:-.02em">${esc(heading)}</h1>
      ${inner}
    </td></tr>
    <tr><td style="padding:18px 28px;border-top:1px solid #eef1f0;font-size:12px;color:#4F6065">
      Hobia Technologies Ltd. &middot; RC 1979341 &middot; Software for African commerce &middot; hobiahq.com
    </td></tr>
  </table>
</td></tr></table></body></html>`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/* ------------------------------------------------------------------ */
/* GET ?check=1 - binding health                                       */
/* ------------------------------------------------------------------ */

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  if (url.searchParams.get('check') !== '1') {
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  }

  const kv = { bound: Boolean(env.WAITLIST_KV), readable: false, entries: null };
  if (kv.bound) {
    try {
      const list = await env.WAITLIST_KV.list({ prefix: 'waitlist:', limit: 1000 });
      kv.readable = true;
      kv.entries = list.keys.length;
    } catch {
      kv.readable = false;
    }
  }

  const mail = {
    token: Boolean(env.ZEPTO_TOKEN),
    from: env.MAIL_FROM ? String(env.MAIL_FROM) : null,
    to: env.MAIL_TO ? String(env.MAIL_TO) : null,
    host: env.ZEPTO_HOST || 'api.zeptomail.com',
    confirmation: String(env.MAIL_CONFIRM || '').toLowerCase() !== 'off'
  };
  mail.ready = mailReady(env);
  mail.alerting = mail.ready && Boolean(env.MAIL_TO);

  const protection = {
    turnstile: Boolean(env.TURNSTILE_SECRET),
    honeypot: true,
    timing: true,
    origin_lock: env.ALLOWED_ORIGIN || 'request origin',
    rate_limit: kv.bound ? `${Number(env.RATE_MAX || 5)}/hour/IP` : 'off (needs WAITLIST_KV)',
    dedupe: kv.bound
  };

  return json({
    ok: true,
    function: 'live',
    kv,
    protection,
    webhook: { bound: Boolean(env.WAITLIST_WEBHOOK) },
    mail,
    storing: kv.readable || Boolean(env.WAITLIST_WEBHOOK)
  });
}

export function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      Allow: 'POST, GET, OPTIONS',
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    }
  });
}

export function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, 405);
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}
