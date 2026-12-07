/*
 * Tiny element builder. Text always goes in as text nodes, never as HTML,
 * and there is no style support: the admin CSP forbids inline styles, so
 * every look comes from a class in styles.css.
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) { if (typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v); }  // never an on* attribute
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function mount(root, ...children) {
  root.replaceChildren();
  append(root, children);
}

/* A polite live region; setting text announces it to screen readers. */
export function statusLine(kind = 'polite') {
  const el = h('p', { class: 'status', role: kind === 'assertive' ? 'alert' : 'status', 'aria-live': kind });
  el.show = (text, tone = '') => { el.textContent = text || ''; el.className = `status${tone ? ` status--${tone}` : ''}`; };
  return el;
}
