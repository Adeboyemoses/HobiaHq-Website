import test from 'node:test';
import assert from 'node:assert/strict';
import { zeptoHost, sendMail } from '../shared/mail.js';

test('zeptoHost accepts only ZeptoMail hosts', () => {
  assert.equal(zeptoHost({}), 'api.zeptomail.com');
  assert.equal(zeptoHost({ ZEPTO_HOST: 'API.ZEPTOMAIL.EU' }), 'api.zeptomail.eu');
  assert.equal(zeptoHost({ ZEPTO_HOST: 'cpaas.zoho.com' }), null);
  assert.equal(zeptoHost({ ZEPTO_HOST: 'evil.example' }), null);
});

test('sendMail never calls fetch for a non-ZeptoMail host', async () => {
  const real = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response('{}'); };
  try {
    const ok = await sendMail({ ZEPTO_TOKEN: 't', MAIL_FROM: 'a@b.co', ZEPTO_HOST: 'cpaas.zoho.com' }, { to: 'x@y.co', subject: 's', html: 'h', text: 't' });
    assert.equal(ok, false);
    assert.equal(called, false);
  } finally { globalThis.fetch = real; }
});
