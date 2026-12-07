/*
 * Sign-in: email (plus Turnstile when a site key is configured), then a
 * six-digit code. The login endpoint answers the same for every address,
 * so the copy never claims a code was sent.
 */
import { api } from '../api.js';
import { errorMessage } from '../lib/errors.js';
import { h, mount, statusLine } from '../lib/dom.js';

const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let turnstileLoading = null;
let activeWidget = null;

/* Removes the rendered Turnstile widget (its iframe and timers) when the email step goes away. */
function removeWidget() {
  if (activeWidget != null && window.turnstile) { try { window.turnstile.remove(activeWidget); } catch { /* already gone */ } }
  activeWidget = null;
}

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!turnstileLoading) {
    turnstileLoading = new Promise((resolve, reject) => {
      const s = h('script', { src: TURNSTILE_SRC, async: true, defer: true });
      s.addEventListener('load', () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile missing'))));
      s.addEventListener('error', () => { turnstileLoading = null; s.remove(); reject(new Error('turnstile failed to load')); });
      document.head.append(s);
    });
  }
  return turnstileLoading;
}

function card(embedded, ...children) {
  return h(embedded ? 'div' : 'main', { class: embedded ? 'signin signin--embedded' : 'signin', id: embedded ? null : 'main' },
    h('div', { class: 'signin__card' },
      h('p', { class: 'brand brand--dark' }, 'Hobia ', h('span', null, 'Insights admin')),
      ...children));
}

/* embedded: rendered inside the sign-in-again dialog over an open editor (no <main>, no full-page backdrop). */
export function renderLogin(root, { siteKey, onSignedIn, notice = '', embedded = false }) {
  let email = '';

  function emailStep(prefill = '', message = '') {
    removeWidget();
    let token = '', widgetId = null;
    const input = h('input', { id: 'email', name: 'email', type: 'email', autocomplete: 'email', required: true, value: prefill, spellcheck: 'false' });
    const challenge = h('div', { class: 'challenge', id: 'challenge' });
    const button = h('button', { class: 'btn btn--green', type: 'submit' }, 'Send me a code');
    const status = statusLine('assertive');
    const resetChallenge = () => { token = ''; if (widgetId != null && window.turnstile) window.turnstile.reset(widgetId); };

    const form = h('form', { class: 'stack', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const value = input.value.trim();
      if (!value || !input.checkValidity()) { status.show('Enter a valid email address.', 'err'); input.focus(); return; }
      if (siteKey && !token) { status.show('Complete the security check, then try again.', 'err'); return; }
      button.disabled = true; status.show('Sending.');
      try {
        await api('/api/admin/login', { method: 'POST', body: { email: value, 'cf-turnstile-response': token } });
        email = value;
        codeStep();
      } catch (err) {
        status.show(errorMessage(err), 'err');
        resetChallenge();
        button.disabled = false;
      }
    } },
    h('div', { class: 'field' }, h('label', { for: 'email' }, 'Email address'), input),
    siteKey ? challenge : null,
    h('div', { class: 'actions' }, button),
    status);

    mount(root, card(embedded,
      h(embedded ? 'h2' : 'h1', { tabindex: '-1', id: embedded ? 'reauth-h' : null }, embedded ? 'Sign in again' : 'Sign in'),
      h('p', { class: 'muted' }, 'Enter the email address you were invited with. We will email you a six-digit code.'),
      form));
    if (message) status.show(message);
    input.focus();

    if (siteKey) {
      loadTurnstile().then((ts) => {
        if (!challenge.isConnected) return;
        widgetId = ts.render(challenge, {
          sitekey: siteKey,
          callback: (t) => { token = t; },
          'expired-callback': () => { token = ''; },
          'error-callback': () => { token = ''; status.show('The security check could not load. Reload the page and try again.', 'err'); }
        });
        activeWidget = widgetId;
      }).catch(() => status.show('The security check could not load. Check your connection and reload the page.', 'err'));
    }
  }

  function codeStep() {
    removeWidget();
    const input = h('input', { id: 'code', name: 'code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code',
      pattern: '[0-9]{6}', maxlength: '6', required: true, class: 'code', 'aria-describedby': 'code-help', spellcheck: 'false' });
    const button = h('button', { class: 'btn btn--green', type: 'submit' }, 'Sign in');
    const status = statusLine('assertive');

    const form = h('form', { class: 'stack', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const code = input.value.replace(/\D/g, '');
      if (code.length !== 6) { status.show('Enter the six digits from the email.', 'err'); input.focus(); return; }
      button.disabled = true; status.show('Checking.');
      try {
        await api('/api/admin/verify', { method: 'POST', body: { email, code } });
        status.show('Signed in.', 'ok');
        await onSignedIn();
      } catch (err) {
        status.show(errorMessage(err), 'err');
        button.disabled = false;
        input.select();
      }
    } },
    h('div', { class: 'field' },
      h('label', { for: 'code' }, 'Six-digit code'),
      input,
      h('p', { id: 'code-help', class: 'hint' }, 'The code expires after 10 minutes.')),
    h('div', { class: 'actions' }, button),
    status);

    const sent = h('p', { class: 'muted' }, 'If ', h('strong', null, email), ' is on the editors list, a code is on its way. Check your inbox and spam folder.');

    mount(root, card(embedded,
      h(embedded ? 'h2' : 'h1', { tabindex: '-1', id: embedded ? 'reauth-h' : null }, 'Check your email'),
      sent,
      form,
      h('div', { class: 'links' },
        h('button', { class: 'linkbtn', type: 'button', onclick: () => emailStep(email, 'Ask for a new code below.') }, 'Send a new code'),
        h('button', { class: 'linkbtn', type: 'button', onclick: () => emailStep('') }, 'Use a different email'))));
    input.focus();
  }

  emailStep('', notice);
}
