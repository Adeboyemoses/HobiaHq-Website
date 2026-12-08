# Insights Admin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Decap + GitHub login with an invite-only, email-code admin where two writers create, image, SEO-tune, schedule and publish Insights articles stored in Cloudflare D1 and R2.

**Architecture:** Articles live in D1 as JSON documents (a working copy and a live copy per row). Pages Functions under `/api/admin/*` serve the admin; `/admin/` is a static app with a Tiptap visual editor. Publishing writes the live copy then triggers the existing GitHub deploy workflow; `build.mjs` fetches published articles from `/api/admin/export` and renders the same static site as today.

**Tech Stack:** Cloudflare Pages Functions, D1, R2, ZeptoMail, Turnstile; Node 22 (`node:test`, `node:sqlite` for tests); `marked`, Tiptap + `tiptap-markdown` bundled with esbuild.

**Spec:** `docs/superpowers/specs/2026-12-07-insights-admin-design.md`

## Global Constraints

- Public site stays static: `script-src 'self'` on public pages; admin gets its own CSP via `public/_headers` (`/admin/*`).
- Session cookie `hobia_admin`: HttpOnly, Secure, SameSite=Strict, 7 days. Login codes: 6 digits, expire in 10 minutes, 5 attempts, stored hashed (SHA-256). Login request form carries Turnstile and is rate limited (5 per hour per IP, in D1).
- Every non-GET admin request needs header `X-Hobia-Admin: 1`.
- Body stored as Markdown; raw HTML is stripped before rendering (preview and build). Caption = Markdown image title; alt = Markdown alt; divider = `---`.
- Images: JPEG, PNG or WebP only (no SVG); max 5 MB after browser processing; resized to max 2000 px wide and converted to WebP in the browser; cover cropped to 1200x630. Served at `/media/<sha256-hex>.webp` with `Cache-Control: public, max-age=31536000, immutable`. Dimensions travel in the URL query (`?w=<n>&h=<n>`).
- Publishing blocked without a cover image or with any image missing alt text. Other checklist items warn only.
- Version history keeps the last 30 versions per article. Scheduling granularity: within 15 minutes, times stored UTC.
- Build retries the export 3 times, then fails (never deploys without articles).
- Secrets and settings: bindings `DB` (D1), `MEDIA` (R2); `ADMIN_EMAILS` (comma list), `BUILD_TOKEN`, `GITHUB_DEPLOY_TOKEN` (fine-grained, this repo only, Actions: write), `GITHUB_REPO`; existing `ZEPTO_TOKEN`, `MAIL_FROM`, `TURNSTILE_SECRET`; new `TURNSTILE_SITE_KEY` (runtime, for the admin).
- No em dashes in copy. Match existing code style (plain ES modules, no TypeScript).
- Shared code lives in `shared/` (not `functions/`, to avoid becoming routes). Node >=22.13.

## Review Focus

1. An email not on the editors list requests a code: same response as a listed one, nothing is sent, nothing stored. (Task 3)
2. Pasted `<script>`, `<img onerror>`, `javascript:` links in an article body never reach rendered HTML. (Task 2)
3. Bad slugs (empty, uppercase, spaces, duplicates, `feed`) are rejected; changing a live article's slug writes a redirect and never creates a loop. (Tasks 5, 6)
4. Two editors save the same article from stale copies: the second gets a 409, nothing is overwritten. (Task 5)
5. Upload of SVG, a script renamed `.png`, or a file over 5 MB is rejected; the media route never serves a key that was not uploaded. (Task 11)

## File Structure

- `migrations/0001_init.sql`, `wrangler.toml` - schema and bindings.
- `shared/format.mjs` - `esc`, `iso`, `fmtDate` (moved out of `src/site.mjs`, which re-exports them).
- `shared/render.mjs` - `slugify`, `renderBody`, `bodyStats`.
- `shared/article-view.mjs` - `articleMarkup(doc, meta)` the `<article>` HTML used by build and preview.
- `shared/mail.js`, `shared/turnstile.js`, `shared/auth.js`, `shared/articles.js`, `shared/publishing.js`, `shared/deploy.js` - logic, each unit-tested.
- `functions/api/admin/**`, `functions/media/[[key]].js` - thin HTTP handlers.
- `admin-src/` (editor app source) built by `scripts/build-admin.mjs` into `public/admin/`.
- `scripts/import-articles.mjs` - one-time import. `tests/**` - `node:test`.

---

### Task 1: Test harness, schema and bindings

**Files:**
- Create: `migrations/0001_init.sql`, `wrangler.toml`, `tests/helpers/d1.mjs`, `tests/schema.test.mjs`
- Modify: `package.json` (scripts `test`: `node --test tests/`; engines `>=22.13`)

**Interfaces:**
- Produces: `createD1(): D1Like` in `tests/helpers/d1.mjs`, an in-memory `node:sqlite` wrapper with `prepare(sql).bind(...).first()/all()/run()` and `batch(stmts)`, with every file in `migrations/` applied in order. Tables: `editors(email PK, name, role, created_at)`, `login_codes(email PK, code_hash, expires_at, attempts)`, `sessions(token_hash PK, email, expires_at)`, `rate_limits(key PK, count, reset_at)`, `articles(id PK, slug UNIQUE, status, working JSON, live JSON NULL, publish_at NULL, published_at NULL, created_at, updated_at, updated_by)`, `article_versions(id INTEGER PK, article_id, doc JSON, kind, created_at, created_by)`, `redirects(from_path PK, to_path)`, `media(key PK, type, size, created_at, created_by)`.

- [ ] **Step 1: Write the failing test** `tests/schema.test.mjs`: `createD1()` has all eight tables; inserting two `articles` with the same `slug` throws.
- [ ] **Step 2: Run `npm test`** - fails (no helper).
- [ ] **Step 3: Write `migrations/0001_init.sql` and `createD1`** (map `.first()` to first row or null, `.all()` to `{results}`, `.run()` to `{success:true}`).
- [ ] **Step 4: Write `wrangler.toml`**: `name = "hobiahq"`, `pages_build_output_dir = "dist"`, current `compatibility_date`, `[[d1_databases]]` binding `DB` / `database_name = "hobiahq-admin"`, `[[r2_buckets]]` binding `MEDIA` / `bucket_name = "hobiahq-media"`. Leave `database_id` as `REPLACE_WITH_ID`.
- [ ] **Step 5: Run `npm test`** - passes.
- [ ] **Step 6: Commit** `git commit -m "Add test harness, D1 schema and wrangler bindings"`

### Task 2: Shared rendering with safe body

**Files:**
- Create: `shared/format.mjs`, `shared/render.mjs`, `tests/render.test.mjs`
- Modify: `src/site.mjs` (re-export `esc`, `iso`, `fmtDate` from `shared/format.mjs`), `build.mjs` (use `renderBody`, `slugify`, `bodyStats`; delete the inline renderer block)

**Interfaces:**
- Produces: `renderBody(markdown: string): string`; `slugify(s: string): string`; `bodyStats(markdown: string): {words: number, minutes: number}` (minutes = max(1, round(words/220))).

- [ ] **Step 1: Write failing tests** in `tests/render.test.mjs`: (a) `renderBody('<script>alert(1)</script>hi')` contains no `<script`; (b) `'<img src=x onerror=alert(1)>'` yields no `onerror`; (c) `'[x](javascript:alert(1))'` yields no `javascript:`; (d) `'## Two words'` yields `<h2 id="two-words">`; (e) `'![Alt](/media/a.webp?w=1200&h=630 "Cap")'` yields `<figure>`, `alt="Alt"`, `width="1200"`, `height="630"`, `<figcaption>Cap</figcaption>`, and `src="/media/a.webp"` (query removed); (f) external link gets `rel="noopener"`, internal does not; (g) `slugify('  Hello, World!  ')` is `hello-world`.
- [ ] **Step 2: Run `node --test tests/render.test.mjs`** - fails.
- [ ] **Step 3: Move the `marked` renderer logic from `build.mjs` into `shared/render.mjs`.** Override the `html` renderer to return `''` for block and inline HTML; reject any link or image href whose scheme is not `http:`, `https:`, `mailto:`, `/` or `#` (render text only). Parse `w`/`h` from the image URL query and emit them as attributes, with `loading="lazy" decoding="async"`.
- [ ] **Step 4: Run tests** - pass. Then regression check: copy current `dist/` to the scratchpad, run `node build.mjs --drafts`, and `diff -r` the `insights/` HTML; expect no differences other than the removed images attributes (none today).
- [ ] **Step 5: Commit** `git commit -m "Extract and harden article rendering"`

### Task 3: Sign-in (mail, Turnstile, codes, sessions)

**Files:**
- Create: `shared/mail.js`, `shared/turnstile.js`, `shared/auth.js`, `functions/api/admin/_middleware.js`, `functions/api/admin/{login,verify,logout,me,config}.js`, `tests/auth.test.mjs`
- Modify: `functions/api/waitlist.js` (import `sendMail`, `emailShell`, `esc`, `verifyTurnstile`; delete its private copies)

**Interfaces:**
- Produces: `sendMail(env, {to, subject, html, text, replyTo?}): Promise<boolean>`; `mailReady(env): boolean`; `emailShell(heading, innerHtml): string`; `esc(s): string`.
- `verifyTurnstile(env, token: string, ip: string|null): Promise<{ok: true} | {ok: false, error: 'challenge_required'|'challenge_failed'|'challenge_unavailable'}>` (ok when `TURNSTILE_SECRET` unset; fail closed when Cloudflare unreachable).
- `ensureSeedEditors(env): Promise<void>` inserts `ADMIN_EMAILS` as role `admin` (name = local part) when missing.
- `requestLoginCode(env, email: string, ip: string): Promise<void>`; `verifyLoginCode(env, email, code): Promise<{ok: true, token: string} | {ok: false}>`; `getSession(env, request): Promise<{email, name, role}|null>`; `destroySession(env, request): Promise<void>`; `sessionCookie(token|null): string`.
- Middleware: sets `context.data.editor`; returns 401 JSON `{ok:false,error:'unauthorized'}` for anything except `login`, `verify`, `config`; returns 403 `csrf` when a non-GET request lacks `X-Hobia-Admin: 1`; for `export`, `deployed`, `due` accepts `Authorization: Bearer <BUILD_TOKEN>` instead of a session.

- [ ] **Step 1: Write failing tests** in `tests/auth.test.mjs` with `createD1()` and a stubbed `globalThis.fetch` recording mail calls: (a) listed email gets exactly one mail containing a 6-digit code, and `verifyLoginCode` with it returns a token that `getSession` accepts; (b) code is single use; (c) 5 wrong codes then the right code fails; (d) code older than 10 minutes fails (set `expires_at` in the past); (e) **unlisted email: `requestLoginCode` resolves, sends no mail, writes no row**; (f) 6th request from one IP within an hour is rate limited by the `login` handler (429) while the response body for listed vs unlisted stays identical; (g) middleware: no cookie 401, POST without header 403, bearer `BUILD_TOKEN` passes on `export` only; (h) `verifyTurnstile` returns `challenge_unavailable` when fetch throws.
- [ ] **Step 2: Run `node --test tests/auth.test.mjs`** - fails.
- [ ] **Step 3: Implement** `shared/mail.js` and `shared/turnstile.js` by moving code out of `waitlist.js` (behaviour unchanged except fail-closed), then `shared/auth.js` (Web Crypto only, no Node APIs) and the handlers. `config.js` returns `{turnstileSiteKey}` from `TURNSTILE_SITE_KEY`. When `env.ENVIRONMENT === 'dev'`, `requestLoginCode` also `console.log`s the code (used by Task 8's manual check); never in any other environment, with a test asserting no log otherwise. `login.js` verifies Turnstile first. `verify.js` sets the cookie.
- [ ] **Step 4: Run all tests** `npm test` - pass. Smoke the contact form handler still passes its honeypot path by a one-line test call.
- [ ] **Step 5: Commit** `git commit -m "Add email-code sign-in for the admin"`

### Task 4: Editors management

**Files:**
- Create: `functions/api/admin/editors.js`, `tests/editors.test.mjs`

**Interfaces:**
- Produces: `GET /api/admin/editors` -> `{editors: [{email,name,role}]}`; `POST` `{email,name,role}` adds (admin only); `DELETE ?email=` removes (admin only; refuses to remove yourself or the last admin; also deletes that person's sessions).
- Consumes: `context.data.editor` from Task 3.

- [ ] **Step 1: Write failing tests:** editor role gets 403 on POST/DELETE; admin can add; duplicate email is 409; cannot delete self; cannot delete the last admin; removed editor's session stops working.
- [ ] **Step 2: Run** - fails. **Step 3: Implement. Step 4: Run** - pass.
- [ ] **Step 5: Commit** `git commit -m "Add editor management"`

### Task 5: Articles: documents, validation, CRUD, versions

**Files:**
- Create: `shared/articles.js`, `functions/api/admin/articles/index.js` (GET list, POST create), `functions/api/admin/articles/[id].js` (GET, PUT, DELETE), `functions/api/admin/articles/[id]/versions.js` (GET list), `functions/api/admin/preview.js`, `shared/article-view.mjs`, `tests/articles.test.mjs`

**Interfaces:**
- A live snapshot is stored as `ArticleDoc & {slug: string, updated: 'YYYY-MM-DD'}` so publish can compare the previous live slug and the build gets `updated`. Put `validateSlug` and `checklist` in a pure module `shared/article-rules.js` (no D1, no Node APIs, so the admin bundle can import it); `shared/articles.js` re-exports them.
- Document shape `ArticleDoc`: `{title, description, date: 'YYYY-MM-DD', author: string, tags: string[], takeaways: string[], body: string, cover: {key, alt, width, height}|null, canonical: string|null, noindex: boolean}`.
- `validateSlug(slug: string): string|null` (error message or null; regex `^[a-z0-9]+(-[a-z0-9]+)*$`, max 80, not `feed`).
- `checklist(doc): {blocking: string[], warnings: string[]}` (blocking: no cover, any image without alt in body or cover; warnings: summary not 120-160 chars, title over 70, no tags, no takeaways).
- `createArticle(env, editor, {title}): Promise<Article>` (unique slug from title, suffix `-2`, `-3`); `listArticles(env): Promise<ArticleSummary[]>`; `getArticle(env, id): Promise<Article|null>`; `saveArticle(env, id, {doc, slug, expectedUpdatedAt, editor, makeVersion: boolean}): Promise<Article>` throws `ConflictError` (HTTP 409) when `expectedUpdatedAt` differs and `SlugError` (400) on invalid or taken slug; `deleteArticle(env, id)` allowed only when `live` is null.
- `Article = {id, slug, status, working: ArticleDoc, live: ArticleDoc|null, publish_at, published_at, updated_at}`.
- `articleMarkup(doc, {slug, updated?}): string`: the `<article class="art">` markup `build.mjs` currently inlines, taking plain data. `POST /api/admin/preview` `{doc, slug}` -> `{html}`.
- Versions: `makeVersion` stores the doc in `article_versions` and prunes to 30.

- [ ] **Step 1: Write failing tests:** slug validation table (empty, `Has Caps`, `a b`, 81 chars, `feed`, valid); duplicate slug rejected; `createArticle` twice with the same title yields `x` and `x-2`; **stale `expectedUpdatedAt` throws ConflictError and leaves the row unchanged**; 31 versions leaves 30; `checklist` blocks on missing cover and on `![](/media/a.webp)` with empty alt; `deleteArticle` refuses a live article; preview of a body with `<script>` contains no `<script`.
- [ ] **Step 2: Run** - fails. **Step 3: Implement** (move the article-page markup out of `build.mjs` into `articleMarkup`; `build.mjs` calls it). **Step 4: Run** - pass; `node build.mjs --drafts` still builds identically.
- [ ] **Step 5: Commit** `git commit -m "Add article storage, validation and preview"`

### Task 6: Publish, unpublish, restore, export, deploy hooks

**Files:**
- Create: `shared/publishing.js`, `shared/deploy.js`, `functions/api/admin/articles/[id]/{publish,unpublish,restore}.js`, `functions/api/admin/{export,deployed,due}.js`, `tests/publishing.test.mjs`

**Interfaces:**
- `triggerDeploy(env): Promise<boolean>` POSTs `workflow_dispatch` for `deploy.yml` on `main` to `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/deploy.yml/dispatches` with `GITHUB_DEPLOY_TOKEN`.
- `publishArticle(env, id, editor, {at?: string}): Promise<Article>` runs `checklist` (throws `BlockedError` listing blockers), snapshots working into `live` and creates a `publish` version; with `at` in the future sets status `scheduled` and `publish_at`; else status `live`, `published_at` now. If the live slug changed from the previous live slug, inserts `redirects(old -> new)` and rewrites any redirect pointing at the old path to point at the new one (no chains, no loops; a redirect from the new slug is deleted).
- `unpublishArticle(env, id)` -> status `draft`, `live` null, deletes redirects pointing to its path. `restoreVersion(env, id, versionId, editor)` loads doc into `working` only.
- `buildExport(env, now: Date): Promise<{generated_at, articles: Array<ArticleDoc & {slug, date, updated}>, redirects: Array<{from, to}>}>` includes `live` of status `live`, plus `scheduled` with `publish_at <= now`.
- `markDeployed(env, now): Promise<number>` flips due `scheduled` to `live`. `dueCount(env, now): Promise<number>` counts `scheduled` with `publish_at <= now`.
- Handlers call `triggerDeploy` via `waitUntil` after publish/unpublish and return `{article, deploy: 'queued'|'failed'}`.

- [ ] **Step 1: Write failing tests:** publish without cover throws `BlockedError`; publish copies working to live and later edits to working leave `live` untouched and absent from `buildExport` changes; scheduled article excluded from export before `publish_at` and included after, and `markDeployed` flips it; slug change A->B writes redirect A->B, then B->C leaves A->C and B->C (no chain); changing back C->A leaves no loop; unpublish removes it from export; export without bearer token is 401 (via middleware); `triggerDeploy` sends the expected URL and `Authorization` header (stub fetch).
- [ ] **Step 2: Run** - fails. **Step 3: Implement. Step 4: Run** - pass.
- [ ] **Step 5: Commit** `git commit -m "Add publishing, export and deploy trigger"`

### Task 7: Build reads published articles from the export

**Files:**
- Modify: `build.mjs`, `package.json` (scripts), `src/styles.css` untouched; `build.mjs` also writes `dist/admin/site.css` (copy of the stylesheet for editor preview)
- Create: `tests/fixtures/export.json`, `tests/build.test.mjs`

**Interfaces:**
- CLI: `node build.mjs --local <file>` reads an export JSON file; otherwise reads `EXPORT_URL` (default `https://hobiahq.com/api/admin/export`) with `Authorization: Bearer $BUILD_TOKEN`, 3 attempts with 1s/2s backoff, then exits non-zero. `--drafts` and `content/insights` reading are removed. Redirects from the export are appended to `dist/_redirects`.
- Scripts: add `"dev": "node build.mjs --local tests/fixtures/export.json && wrangler pages dev dist"`. Keep `"build": "node build.mjs"` here; Task 8 changes it to run `scripts/build-admin.mjs` first.

- [ ] **Step 1: Write failing test** `tests/build.test.mjs` running `node build.mjs --local tests/fixtures/export.json` into a temp output (add `--out <dir>`): article page exists with title, cover `og:image`, JSON-LD `BlogPosting` with the cover as `image`, `/insights/feed.xml` lists it, `sitemap.xml` includes it, `/insights/<slug>.md` exists, `_redirects` contains the fixture redirect; with an unreachable `EXPORT_URL` and no `--local` the process exits non-zero after 3 attempts (use a short `BUILD_RETRY_DELAY_MS=1`).
- [ ] **Step 2: Run** - fails. **Step 3: Implement.** Cover present -> `og:image` and JSON-LD use `/media/...`, hero `<img>` gets width/height and `fetchpriority="high"`; no cover -> existing generated share image. Remove `gray-matter` use.
- [ ] **Step 4: Run `npm test`** - passes.
- [ ] **Step 5: Commit** `git commit -m "Build the Insights pages from the admin export"`

### Task 8: Admin app shell, sign-in screen, article list

**Files:**
- Create: `admin-src/index.html`, `admin-src/main.js`, `admin-src/api.js`, `admin-src/styles.css`, `admin-src/views/{login,list,editors}.js`, `scripts/build-admin.mjs`
- Modify: `public/_headers` (`/admin/*` CSP: `default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; img-src 'self' data: blob:; style-src 'self'`), `package.json` (`esbuild`, `tiptap-markdown`, `@tiptap/core`, `@tiptap/starter-kit`, `@tiptap/extension-link`, `@tiptap/extension-image` as devDependencies)

**Interfaces:**
- `scripts/build-admin.mjs`: bundles `admin-src/main.js` with esbuild into `admin-dist/` (`app.<hash>.js`, `index.html`, CSS; `admin-dist/` is git-ignored). `build.mjs` copies `admin-dist/` over `dist/admin/` after copying `public/`, so the new `index.html` wins over the old Decap one. Set `"build": "node scripts/build-admin.mjs && node build.mjs"` in `package.json`.
- `api.js`: `api(path, {method, body}): Promise<json>` adds `X-Hobia-Admin: 1`, redirects to the sign-in view on 401.
- Views follow the brand in `src/styles.css` (ink, green, mint; Hanken Grotesk).

- [ ] **Step 0: Add `admin-dist/` to `.gitignore`.**
- [ ] **Step 1: Implement** sign-in (email, Turnstile widget from `/api/admin/config`, then code entry), article list (title, status chip draft/scheduled/live, updated, New article), and an Editors page (admin only).
- [ ] **Step 2: Verify manually** with `npm run dev` after `wrangler d1 migrations apply DB --local`: seed `ADMIN_EMAILS=you@example.com` in `.dev.vars`, request a code (mail will be unconfigured, so log the code to the console only when `env.ENVIRONMENT === 'dev'`), sign in, see an empty list, sign out. Use the Chrome tools for a screenshot at 1280 and 390 px.
- [ ] **Step 3: Commit** `git commit -m "Add admin shell, sign-in and article list"`

### Task 9: Visual editor and publish flow

**Files:**
- Create: `admin-src/views/editor.js`, `admin-src/editor/{tiptap.js,toolbar.js,fields.js}`

**Interfaces:**
- Consumes: Task 5 and 6 endpoints. Tiptap with StarterKit (H2/H3 only), Link, Image, and `tiptap-markdown` for load and save; paste handling strips unsupported marks.
- Behavior: autosave working copy 2 s after typing stops (`makeVersion:false`); Save button saves with `makeVersion:true`; `expectedUpdatedAt` sent on each save, a 409 shows "Someone else changed this article. Reload." and stops autosave; fields are title, summary, topics (chips), "In short" points, author (select from editors plus Hobia), publish date, slug; Preview opens the `/api/admin/preview` HTML in an iframe with `/admin/site.css`; Publish shows the checklist and the "live in about two minutes" state; Unpublish with confirmation.

- [ ] **Step 1: Implement. Step 2: Verify manually:** create, type with every toolbar item, reload and confirm content round-trips, paste a `<script>` from the clipboard and confirm it is gone in Preview, publish a fixture article and confirm the stubbed deploy call (log in dev), edit from two tabs and confirm the 409 message.
- [ ] **Step 3: Commit** `git commit -m "Add the visual editor and publish flow"`

### Task 10: Import, cutover, remove Decap and GitHub login

**Files:**
- Create: `scripts/import-articles.mjs`, `tests/import.test.mjs`
- Modify: `.github/workflows/deploy.yml` (build step env `BUILD_TOKEN`; after deploy a step that POSTs `{"asOf": <generated_at from the export the build used>}` (numeric epoch ms, unchanged) with `Authorization: Bearer $BUILD_TOKEN` and `Content-Type: application/json` to `https://hobiahq.com/api/admin/deployed` (a missing asOf is a 400; build.mjs must therefore save the export's `generated_at` to a file such as `dist/.export-generated-at` that is NOT deployed, or the workflow must keep the export JSON as a build artifact); `cancel-in-progress: false`), `README.md` (replace admin and CMS sections; list every setting from Global Constraints and the cutover order)
- Delete: `public/admin/vendor/`, `public/admin/config.yml`, `public/admin/index.html`, `functions/api/auth.js`, `functions/api/callback.js`. **Keep `content/insights/` and `gray-matter`** until the user has run the production import; README lists their removal as a post-cutover step.

**Interfaces:**
- `articlesToSql(dir: string): string` reads `*.md` front matter + body into `ArticleDoc` rows (status `draft`, `live` null) and returns idempotent SQL (`INSERT ... ON CONFLICT(slug) DO NOTHING`); `node scripts/import-articles.mjs --remote|--local` writes it to a temp file and runs `wrangler d1 execute DB --file`.

- [ ] **Step 1: Write failing test:** executing `articlesToSql` output for a temp folder with two articles against `createD1()` yields two `draft` rows, slugs from filenames minus date prefix, body preserved; executing it twice does not duplicate.
- [ ] **Step 2: Run** - fails. **Step 3: Implement. Step 4: Run** - passes.
- [ ] **Step 5: Cutover, in this order (user performs the dashboard steps, listed in README):** create D1 and R2, paste `database_id`, apply migrations remotely, set secrets and bindings, deploy Functions, import, confirm `curl -H "Authorization: Bearer $BUILD_TOKEN" https://hobiahq.com/api/admin/export` returns JSON, then merge the workflow change and delete the old files in the same commit.
- [ ] **Step 6: Commit** `git commit -m "Import articles and retire Decap and GitHub sign-in"`

*Phase 1 (sign-in, editor, publish, migration) ends here.*

### Task 11: Image upload API and media route

**Files:**
- Create: `functions/api/admin/media.js` (POST), `functions/media/[[key]].js` (GET), `shared/media.js`, `tests/media.test.mjs`

**Interfaces:**
- `storeImage(env, editor, bytes: ArrayBuffer, claimedType: string): Promise<{key: string, url: string}>` verifies magic bytes (JPEG, PNG, WebP), rejects SVG/other types and `size > 5 * 1024 * 1024`, key = `sha256(bytes) + '.webp'` for WebP (JPEG/PNG keep their own extension), writes R2 and a `media` row; idempotent for identical bytes.
- `GET /media/<key>` serves only keys present in the `media` table, with the immutable cache header and the stored content type.

- [ ] **Step 1: Write failing tests** with a fake R2 object: valid WebP stored and served with the immutable header; **SVG rejected; text file renamed `x.png` rejected (magic bytes); 5 MB + 1 rejected; GET of a key not in `media` is 404 even if present in R2**; same bytes twice give one row.
- [ ] **Step 2: Run** - fails. **Step 3: Implement. Step 4: Run** - pass.
- [ ] **Step 5: Commit** `git commit -m "Add image upload and media serving"`

### Task 12: Cover and inline images in the editor

**Files:**
- Create: `admin-src/editor/{images.js,crop.js}`; Modify: `admin-src/editor/toolbar.js`, `admin-src/editor/fields.js`

**Interfaces:**
- `processImage(file: File, {cropTo?: {w: 1200, h: 630}}): Promise<Blob>` (canvas: max 2000 px wide, WebP quality 0.85; optional centre-biased crop with a drag-to-reposition UI). Cover field requires alt text before the upload counts; inline image dialog requires alt, optional caption; inserted URL is `/media/<key>?w=<n>&h=<n>`.

- [ ] **Step 1: Implement. Step 2: Verify manually:** upload a 6000 px JPEG as cover (becomes 1200x630 WebP under 5 MB), try a `.svg` (blocked with a plain message), insert an inline image with caption, publish the fixture article, build with the export and open the page: hero has width/height, `og:image` is the cover.
- [ ] **Step 3: Commit** `git commit -m "Add cover and inline image editing"`

### Task 13: SEO panel and live previews

**Files:**
- Create: `admin-src/editor/seo.js`, `shared/seo-meter.js`, `tests/seo.test.mjs`

**Interfaces:**
- `meter(text: string, {min, max}): {length: number, state: 'short'|'good'|'long'}` (title 30-70, summary 120-160). Panel: meters, slug, canonical, "hide from search" (maps to `noindex`), Google-style result preview (title, `hobiahq.com › insights › slug`, summary) and a share card preview (cover, title, summary); the pre-publish checklist from `checklist(doc)` shown beside Publish.
- Build honours `noindex` (robots meta, excluded from sitemap and feed) and `canonical`.

- [ ] **Step 1: Write failing tests:** meter table (29 short, 30 good, 70 good, 71 long); build test: fixture article with `noindex: true` is absent from `sitemap.xml` and has `noindex` robots meta; custom canonical appears.
- [ ] **Step 2: Run** - fails. **Step 3: Implement. Step 4: Run** - pass; manual check of the panel at 1280 and 390 px.
- [ ] **Step 5: Commit** `git commit -m "Add the SEO panel and previews"`

### Task 14: Scheduling

**Files:**
- Create: `.github/workflows/scheduled-publish.yml`; Modify: `admin-src/views/editor.js`, `tests/publishing.test.mjs`

**Interfaces:**
- Consumes: `dueCount`, `markDeployed` (Task 6). Workflow: cron `*/15 * * * *` calls `GET /api/admin/due` with `BUILD_TOKEN`; if `{due: n}` with `n > 0`, runs `gh workflow run deploy.yml` (job `permissions: actions: write`, `GH_TOKEN: ${{ github.token }}`). Editor: "Schedule" next to Publish with a date and time picker in the editor's time zone, converted to UTC.

- [ ] **Step 1: Write failing tests:** `GET due` returns `{due: 0}` before time and `{due: 1}` after; after `markDeployed`, `{due: 0}`; scheduling a time in the past publishes immediately.
- [ ] **Step 2: Run** - fails. **Step 3: Implement. Step 4: Run** - pass. Manually schedule two minutes ahead in dev and confirm the status chip.
- [ ] **Step 5: Commit** `git commit -m "Add scheduled publishing"`

### Task 15: Version history

**Files:**
- Create: `admin-src/editor/history.js`; Modify: `functions/api/admin/articles/[id]/versions.js` (GET one version), `tests/articles.test.mjs`

**Interfaces:**
- `GET /api/admin/articles/:id/versions` -> `{versions: [{id, kind, created_at, created_by}]}`; `GET ...?version=<id>` -> `{doc}`. UI: History drawer listing versions, a read-only preview, and Restore (calls `restore`, loads into the working copy, shows "Restored. Publish to make it live").

- [ ] **Step 1: Write failing test:** restore puts the old doc in `working`, leaves `live` unchanged, and a later `publish` makes it live. **Step 2: Run** - fails. **Step 3: Implement. Step 4: Run** - pass. **Step 5: Commit** `git commit -m "Add version history"`

---

## Self-review

- **Spec coverage:** sign-in (3, 4), editor (9), images (11, 12), SEO (5 checklist, 13), publish/unpublish/preview (5, 6, 9), scheduling (6, 14), history (5, 15), migration and removal (10), settings (Global Constraints, 10, README), build on export with retries (7), redirects (6, 7), safe body (2), author list (8, 9). Gap closed: `TURNSTILE_SITE_KEY` added for the admin.
- **Names checked across tasks:** `checklist`, `saveArticle`, `publishArticle`, `buildExport`, `markDeployed`, `dueCount`, `triggerDeploy`, `storeImage`, `renderBody`, `articleMarkup` are defined once and reused with the same signatures.
- **Proportion:** code bodies are left to the implementer; only signatures, test assertions and spec values are fixed.
