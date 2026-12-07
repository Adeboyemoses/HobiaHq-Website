// Builds the admin app: admin-src/ -> admin-dist/ (git-ignored). build.mjs copies admin-dist/ over dist/admin/.
// Output: index.html, app.<hash>.js, app.<hash>.css. Paths are absolute under /admin/.
import fs from 'fs';
import path from 'path';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'admin-src');
const OUT = path.join(ROOT, 'admin-dist');

fs.rmSync(OUT, { recursive: true, force: true });

const result = await esbuild.build({
  entryPoints: { app: path.join(SRC, 'main.js'), 'app-css': path.join(SRC, 'styles.css') },
  bundle: true,
  format: 'esm',
  target: ['es2022'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  entryNames: 'app.[hash]',
  outdir: OUT,
  external: ['/assets/*'],   // fonts are served by the public site
  metafile: true,
  logLevel: 'warning'
});

const outputs = Object.keys(result.metafile.outputs).map((f) => path.basename(f));
const js = outputs.find((f) => f.endsWith('.js'));
const css = outputs.find((f) => f.endsWith('.css'));
if (!js || !css) throw new Error(`build-admin: expected a .js and a .css output, got ${outputs.join(', ')}`);

const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8').replace('__JS__', js).replace('__CSS__', css);
if (/\sstyle=|<script(?![^>]*\ssrc=)/i.test(html)) throw new Error('build-admin: index.html must not carry inline scripts or styles');
fs.writeFileSync(path.join(OUT, 'index.html'), html);

console.log(`admin built -> admin-dist/ (${js}, ${css})`);
