/**
 * GET    /api/admin/editors          list editors (any signed-in editor)
 * POST   /api/admin/editors          add { email, name, role } (admin only)
 * DELETE /api/admin/editors?email=   remove an editor and their sessions (admin only)
 */
import { normaliseEmail } from '../../../shared/auth.js';
import { json, readJson } from '../../../shared/http.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES = new Set(['admin', 'editor']);

const forbidden = () => json({ ok: false, error: 'forbidden' }, 403);
const isAdmin = (data) => data?.editor?.role === 'admin';

export async function onRequestGet({ env }) {
  const { results } = await env.DB.prepare('SELECT email, name, role FROM editors ORDER BY created_at, email').all();
  return json({ editors: results.map(({ email, name, role }) => ({ email, name, role })) });
}

export async function onRequestPost({ request, env, data }) {
  if (!isAdmin(data)) return forbidden();
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'bad_request' }, 400);

  const email = normaliseEmail(body.email);
  const name = String(body.name ?? '').replace(/[\r\n]+/g, ' ').trim();
  const role = body.role;
  if (!EMAIL.test(email) || email.length > 254) return json({ ok: false, error: 'invalid_email' }, 400);
  if (name.length < 1 || name.length > 120) return json({ ok: false, error: 'invalid_name' }, 400);
  if (!ROLES.has(role)) return json({ ok: false, error: 'invalid_role' }, 400);

  const res = await env.DB
    .prepare('INSERT OR IGNORE INTO editors (email, name, role, created_at) VALUES (?, ?, ?, ?)')
    .bind(email, name, role, Date.now()).run();
  if (!res.meta?.changes) return json({ ok: false, error: 'exists' }, 409);
  return json({ ok: true, editor: { email, name, role } });
}

export async function onRequestDelete({ request, env, data }) {
  if (!isAdmin(data)) return forbidden();
  const email = normaliseEmail(new URL(request.url).searchParams.get('email'));
  if (!email) return json({ ok: false, error: 'invalid_email' }, 400);
  if (email === normaliseEmail(data.editor.email)) return json({ ok: false, error: 'cannot_remove_self' }, 400);

  const target = await env.DB.prepare('SELECT role FROM editors WHERE email = ?').bind(email).first();
  if (!target) return json({ ok: false, error: 'not_found' }, 404);

  // Guarded delete: only removes an admin if another admin remains.
  const del = await env.DB.prepare(
    `DELETE FROM editors WHERE email = ?1
       AND (role != 'admin' OR (SELECT COUNT(*) FROM editors WHERE role = 'admin' AND email != ?1) > 0)`
  ).bind(email).run();
  if (!del.meta?.changes) return json({ ok: false, error: 'last_admin' }, 400);

  await env.DB.prepare('DELETE FROM sessions WHERE email = ?').bind(email).run();
  return json({ ok: true });
}
