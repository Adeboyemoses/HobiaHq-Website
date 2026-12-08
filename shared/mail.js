/**
 * ZeptoMail transport and the shared email chrome, used by /api/waitlist
 * and the admin sign-in. Runs in Cloudflare Workers: fetch only.
 *
 *   ZEPTO_TOKEN     Send Mail token, raw or "Zoho-enczapikey ..."
 *   MAIL_FROM       Verified sender
 *   MAIL_FROM_NAME  Optional display name. Defaults to "Hobia".
 *   ZEPTO_HOST      Optional. api.zeptomail.com (default), .eu or .in
 */

export function mailReady(env) {
  return Boolean(env.ZEPTO_TOKEN && env.MAIL_FROM);
}

/** The only hosts the ZeptoMail token may be sent to. A wrong ZEPTO_HOST must fail, not leak the token. */
export const ZEPTO_HOSTS = ['api.zeptomail.com', 'api.zeptomail.eu', 'api.zeptomail.in'];

/** The configured ZeptoMail host, or null when ZEPTO_HOST is set to something that is not a ZeptoMail host. */
export function zeptoHost(env) {
  const host = String(env.ZEPTO_HOST || 'api.zeptomail.com').trim().toLowerCase();
  return ZEPTO_HOSTS.includes(host) ? host : null;
}

export async function sendMail(env, { to, subject, html, text, replyTo }) {
  if (!mailReady(env)) return false;
  const host = zeptoHost(env);
  if (!host) {
    console.error('zeptomail: ZEPTO_HOST is not a ZeptoMail host; not sending');
    return false;
  }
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
export function emailShell(heading, inner) {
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

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
