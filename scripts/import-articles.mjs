// Imports the Markdown articles in content/insights/ into the admin database as DRAFT rows.
// Safe to run again: an article already imported (same id, even if an editor changed its address since) or an
// address already in use is left alone.
//   node scripts/import-articles.mjs --local|--remote [--dir content/insights]
//   node scripts/import-articles.mjs --print      (just print the SQL)
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import matter from 'gray-matter';
import { slugify } from '../shared/render.mjs';
import { validateDoc } from '../shared/article-rules.js';

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

/** Stable UUID-shaped id derived from the slug, so reruns produce the same row. */
const idFor = (slug) => {
  const h = crypto.createHash('sha256').update(`hobia-article:${slug}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

const isoDate = (v) => {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
};
const list = (v) => (Array.isArray(v) ? v.map(String) : []);

/** Reads every *.md in dir and returns [{ slug, id, doc, ts, file }]. */
export function readArticles(dir) {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((file) => {
    const { data, content } = matter(fs.readFileSync(path.join(dir, file), 'utf8'));
    const slug = slugify(path.basename(file, '.md').replace(/^\d{4}-\d{2}-\d{2}-/, ''));
    const date = isoDate(data.date);
    const doc = {
      title: String(data.title ?? ''),
      description: String(data.description ?? ''),
      date: date ?? new Date().toISOString().slice(0, 10),
      author: data.author ? String(data.author) : 'Hobia',
      tags: list(data.tags),
      takeaways: list(data.takeaways),
      body: content.trim(),
      cover: null,
      canonical: null,
      noindex: false,
    };
    const ts = date ? Date.parse(`${date}T00:00:00Z`) : Date.now();
    return { slug, id: idFor(slug), doc, ts, file };
  });
}

/** Idempotent SQL that inserts each article as a draft. OR IGNORE covers both the id and the slug constraints. */
export function articlesToSql(dir) {
  return readArticles(dir).map(({ slug, id, doc, ts }) =>
    `INSERT OR IGNORE INTO articles (id, slug, status, working, live, publish_at, published_at, created_at, updated_at, updated_by) ` +
    `VALUES (${q(id)}, ${q(slug)}, 'draft', ${q(JSON.stringify(doc))}, NULL, NULL, NULL, ${ts}, ${ts}, 'import');`).join('\n') + '\n';
}

function main(argv) {
  const dirAt = argv.indexOf('--dir');
  const dir = path.resolve(dirAt >= 0 ? argv[dirAt + 1] : 'content/insights');
  const print = argv.includes('--print');
  const target = argv.includes('--remote') ? '--remote' : argv.includes('--local') ? '--local' : null;
  if (!print && !target) {
    console.error('Usage: node scripts/import-articles.mjs --local|--remote|--print [--dir content/insights]');
    process.exit(2);
  }
  for (const a of readArticles(dir)) {
    for (const msg of validateDoc(a.doc)) console.error(`Warning: ${a.file}: ${msg}`);
  }
  const seen = new Map();
  let collisions = 0;
  for (const a of readArticles(dir)) {
    if (seen.has(a.slug)) { collisions++; console.error(`Warning: ${a.file} and ${seen.get(a.slug)} both become the address "${a.slug}". Only the first is imported.`); }
    else seen.set(a.slug, a.file);
  }
  if (collisions && target === '--remote' && !argv.includes('--allow-collisions')) {
    console.error('Refusing to import. Rename the files, or pass --allow-collisions to import anyway.');
    process.exit(1);
  }
  const sql = articlesToSql(dir);
  if (print) { process.stdout.write(sql); return; }
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hobia-import-')), 'import.sql');
  fs.writeFileSync(tmp, sql);
  try {
    const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'DB', target, '--file', tmp], { stdio: 'inherit' });
    process.exitCode = r.status ?? 1;
  } finally {
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
