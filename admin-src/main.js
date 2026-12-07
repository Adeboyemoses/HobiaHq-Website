/*
 * Hobia Insights admin. Boots by asking /api/admin/me: signed in shows the
 * hash-routed app (#/, #/editors, #/edit/<id>), a 401 shows sign-in.
 */
import { api, setUnauthorizedHandler } from './api.js';
import { parseRoute } from './lib/route.js';
import { errorMessage } from './lib/errors.js';
import { h, mount } from './lib/dom.js';
import { renderLogin } from './views/login.js';
import { renderList } from './views/list.js';
import { renderEditors } from './views/editors.js';
import { renderEditor } from './views/editor.js';
import { isArticleId } from './lib/ids.js';

const root = document.getElementById('app');
let me = null;
let config = null;
let renderId = 0;
// The current view's cleanup and its "may I leave?" check (the editor uses both).
let leaveHooks = [];
let leaveGuard = null;
let holdsWork = null;
let reauthing = null;
let shownHash = location.hash;
let revertingHash = false;

function teardown() {
  const hooks = leaveHooks;
  leaveHooks = [];
  leaveGuard = null;
  holdsWork = null;
  for (const fn of hooks) { try { fn(); } catch (e) { console.error(e); } }
}

setUnauthorizedHandler(() => {
  if (!me) return;
  // A view holding unsaved work (the editor) stays mounted; sign-in opens over it instead.
  if (holdsWork && holdsWork()) { reauth(); return; }
  me = null;
  showLogin('Your session has ended. Sign in again.');
});

/*
 * Sign in again without leaving the page: a modal dialog over the current view. Resolves once signed in;
 * callers retry their request. Escape does not close it (there is nothing to go back to without a session).
 */
function reauth() {
  if (reauthing) return reauthing;
  reauthing = new Promise((resolve) => {
    const body = h('div', { class: 'reauth__body' });
    const dlg = h('dialog', { class: 'reauth', 'aria-labelledby': 'reauth-h' }, body);
    dlg.addEventListener('cancel', (e) => e.preventDefault());
    document.body.append(dlg);
    dlg.showModal();
    const start = (siteKey) => renderLogin(body, {
      siteKey, embedded: true,
      notice: 'Your session has ended. Sign in again and your changes will be saved. Nothing you typed is lost.',
      onSignedIn: async () => {
        const res = await api('/api/admin/me');
        me = res.editor;
        dlg.close();
        dlg.remove();
        reauthing = null;
        resolve();
      }
    });
    if (config) start(config.turnstileSiteKey || '');
    else api('/api/admin/config').then((c) => { config = c; start(c.turnstileSiteKey || ''); }, () => start(''));
  });
  return reauthing;
}

async function showLogin(notice = '') {
  renderId++;
  teardown();
  document.title = 'Sign in · Hobia admin';
  if (!config) {
    try {
      config = await api('/api/admin/config');
    } catch (err) {
      mount(root, fatal(`Sign-in could not load. ${errorMessage(err)}`));
      return;
    }
  }
  renderLogin(root, { siteKey: config.turnstileSiteKey || '', notice, onSignedIn: async () => {
    const res = await api('/api/admin/me');
    me = res.editor;
    if (parseRoute(location.hash).name === 'notfound') location.hash = '#/';
    render();
  } });
}

function fatal(text) {
  return h('main', { class: 'signin', id: 'main' }, h('div', { class: 'signin__card' },
    h('h1', null, 'Something went wrong'), h('p', { class: 'status status--err', role: 'alert' }, text),
    h('p', null, h('a', { href: '/admin/' }, 'Reload'))));
}

async function signOut(button) {
  button.disabled = true;
  try { await api('/api/admin/logout', { method: 'POST', quiet401: true }); } catch { /* the cookie is cleared server-side either way */ }
  me = null;
  location.hash = '#/';
  showLogin('You are signed out.');
}

function shell(route) {
  const link = (href, text, active) => h('a', { href, class: 'nav__link', 'aria-current': active ? 'page' : null }, text);
  const out = h('button', { class: 'btn btn--ghost-dark btn--sm', type: 'button', onclick: () => signOut(out) }, 'Sign out');
  const main = h('main', { class: 'wrap page', id: 'main' });
  mount(root,
    h('a', { class: 'skip', href: '#main', onclick: (e) => { e.preventDefault(); main.querySelector('h1')?.focus(); } }, 'Skip to content'),
    h('header', { class: 'bar' },
      h('div', { class: 'wrap bar__inner' },
        h('a', { class: 'brand', href: '#/' }, 'Hobia ', h('span', null, 'Insights')),
        h('nav', { class: 'nav', 'aria-label': 'Admin' },
          link('#/', 'Articles', route.name === 'list' || route.name === 'edit'),
          me.role === 'admin' ? link('#/editors', 'Editors', route.name === 'editors') : null),
        h('div', { class: 'who' },
          h('span', { class: 'who__name' }, h('span', { class: 'sr-only' }, 'Signed in as '), me.name || me.email),
          out))),
    main);
  return main;
}

function notFound(main) {
  mount(main,
    h('div', { class: 'pagehead' }, h('h1', { tabindex: '-1' }, 'Page not found')),
    h('p', null, h('a', { href: '#/' }, 'Back to articles')));
}

const TITLES = { list: 'Articles', editors: 'Editors', edit: 'Edit article', notfound: 'Not found' };

function render() {
  if (!me) return;
  const id = ++renderId;
  teardown();
  shownHash = location.hash;
  const route = parseRoute(location.hash);
  // The id goes into API paths: anything but a UUID is "not found", never a request.
  if (route.name === 'edit' && !isArticleId(route.id)) route.name = 'notfound';
  document.title = `${TITLES[route.name]} · Hobia admin`;
  const main = shell(route);
  const ctx = {
    me, alive: () => id === renderId, navigate: (href) => { location.hash = href; }, reload: () => render(),
    onLeave: (fn) => { if (id === renderId) leaveHooks.push(fn); },
    setLeaveGuard: (fn) => { if (id === renderId) leaveGuard = fn; },
    setHoldsWork: (fn) => { if (id === renderId) holdsWork = fn; },
    reauth: () => reauth()
  };
  const views = { list: renderList, editors: renderEditors, edit: (m, c) => renderEditor(m, c, route.id), notfound: notFound };
  Promise.resolve(views[route.name](main, ctx)).finally(() => {
    if (id === renderId && document.activeElement === document.body) main.querySelector('h1')?.focus();
  });
}

window.addEventListener('hashchange', () => {
  if (!me) return;
  if (revertingHash) { revertingHash = false; return; }
  if (leaveGuard && !leaveGuard()) {
    // Stay: put the old address back without re-rendering.
    revertingHash = true;
    location.hash = shownHash;
    return;
  }
  render();
});

(async function boot() {
  try {
    const res = await api('/api/admin/me', { quiet401: true });
    me = res.editor;
    render();
  } catch (err) {
    if (err.status === 401) showLogin();
    else mount(root, fatal(errorMessage(err)));
  }
})();
