# Insights admin: design

Status: awaiting approval. Builder check done. Date: 2026-12-07.

## Intent and why

Insights articles are currently Markdown files that are edited through Decap CMS, which signs in with GitHub and commits to the repository. Hobia wants to stop requiring GitHub accounts and Markdown. Two people will write articles: one technical, one not. The non-technical writer must be able to write, add images and publish alone, and every article must be strong for search (SEO) and for sharing.

The public site stays what it is: a fast static site on Cloudflare Pages. Only the way articles are written and stored changes.

## Goals

- Sign in without GitHub, using the editor's work email.
- A rich, visual editor (headings, lists, links, quotes, inline images) that a non-technical person can use with no training.
- A cover image per article, plus inline images, with required alt text.
- SEO controls per article, with live previews of the search result and the share card.
- Draft, preview, publish, unpublish, and edit published articles.
- Scheduled publishing and a version history (revert to an earlier save).
- Existing articles carry over unchanged, with the same addresses (today all three are drafts; see "Details settled after review").

## Non-goals

- Comments, newsletters, multiple languages, analytics.
- Roles beyond two: admin (can add/remove editors) and editor.
- Editing other site pages (Home, About and so on). They stay in code.
- A general-purpose CMS. This serves Insights only.

## Anti-goals (a failure even if it technically works)

- The public site becomes dynamic, slower, or goes down when the database is down.
- Published articles lose their addresses, structured data, feed, sitemap or Markdown copies.
- A non-technical writer needs to know what Markdown, Git or HTML is.
- Someone other than the two invited people can sign in or publish.

## Constraints

- Cloudflare Pages + Pages Functions is the platform. No separate server.
- ZeptoMail (already used by the contact form) sends the sign-in emails.
- Page-level CSP is strict (`script-src 'self'`). The admin gets its own rules.
- The build is `node build.mjs`, run in GitHub Actions and deployed with wrangler.

## Approaches considered

1. **Own admin on Cloudflare (chosen by Hobia).** D1 database for articles, R2 for images, email-code login, a custom editor. Public site remains static, rebuilt on publish.
2. Keep Decap and replace only the login. Rejected: still Markdown files, still GitHub commits, editor is still a Markdown form.
3. Hosted CMS (Sanity, Storyblok). Rejected: third-party account and cost, content leaves the repo.

Within approach 1, how a publish reaches the live site:

- **A. Rebuild on publish (chosen).** Publish triggers a rebuild; the build reads published articles from the database. The public site stays pure static files. Cost: a one-to-two minute delay between Publish and live.
- B. Render articles from the database on every request. Instant, but the site then depends on the database, and the feed, sitemap, share images and `llms.txt` all have to be rebuilt as dynamic routes. Rejected.

## Design

### Where things live

| Thing | Where |
|---|---|
| Articles, versions, editors, sessions | Cloudflare D1 (binding `DB`) |
| Uploaded images | Cloudflare R2 (binding `MEDIA`), served at `/media/<key>` by a Function with a one-year immutable cache |
| Admin app | Static files under `/admin/`, plus Functions under `/api/admin/` |
| Public site | Unchanged static output in `dist/` |

### Sign-in

- Invite-only. An admin adds an email address; only listed addresses can sign in.
- The person enters their email, receives a six-digit code by email (ZeptoMail), enters it, and gets a session cookie (HttpOnly, Secure, SameSite=Strict, 7 days).
- Codes expire in 10 minutes, allow 5 attempts, and are stored hashed. The request form carries Turnstile and is rate-limited. The response never reveals whether an address is on the list.
- State-changing requests also need a custom header, as CSRF protection.
- The two seed admins are set by a one-time secret (`ADMIN_EMAILS`), so the first sign-in works without a database edit.

### The editor

- A visual (WYSIWYG) editor. The article body is stored as Markdown so the existing `.md` copies, `llms.txt` and the renderer keep working. Editors never see it.
- Toolbar: heading 2 and 3, bold, italic, link, bulleted and numbered lists, quote, image, divider.
- Fields: title, summary, cover image, topics, "In short" points, author, publish date, status.
- Autosave of the working draft; explicit Save, Preview, Publish, Unpublish.
- Preview uses the same render code as the public build, so what the editor sees is what ships.

### Images

- Cover image: required to publish. Cropped to 1200 by 630 in the browser at upload. Used as the article hero, the share image (`og:image`, `twitter:image`) and in the structured data. If no cover is set, the existing generated share image is the fallback.
- Inline images: uploaded from the editor. Alt text is required; a caption is optional.
- The browser resizes to at most 2000 px wide and converts to WebP before upload. Limit 5 MB after processing; JPEG, PNG, WebP accepted.
- Published pages use `loading="lazy"`, explicit width and height (to avoid layout shift), and `fetchpriority="high"` for the cover.

### SEO

- Per-article fields: title (with a length meter), summary/meta description (with a length meter), address (slug, auto from title, editable until first publish, after which changes create a redirect), topics, cover alt text, optional canonical URL, optional "hide from search" switch.
- Two live previews: a Google-style search result and a LinkedIn/X share card.
- Output already produced by the build and kept: BlogPosting JSON-LD, breadcrumbs, sitemap, Atom feed, canonical, Open Graph, Twitter tags, `.md` copy, `llms.txt`.
- A pre-publish checklist (missing cover, missing alt text, summary too long or short, no topics) that warns but does not block, except for missing cover and missing alt text, which block.

### Publishing

- Publish and Unpublish write to D1, then call a deploy hook (a GitHub `workflow_dispatch`, since deploys already run there). The admin shows "Publishing... live in about two minutes" and the live/not-live state.
- The build fetches `GET /api/admin/export` with a build token (`BUILD_TOKEN`, a secret shared by Cloudflare and the GitHub workflow) and gets all published articles as JSON. If the export fails or returns an error, the build fails; it never deploys a site with the articles missing.
- Scheduling: an article can be given a future publish time. A GitHub Actions cron (every 15 minutes) asks the API whether anything is due and triggers the deploy if so. Scheduled articles go live within 15 minutes of their time, plus build time.
- Version history: every save of a published or scheduled article keeps a version; an editor can view and restore any of the last 30.

### Migration

- A one-time import script loads the three existing articles from `content/insights/` into D1, preserving slug, dates and draft state (all three are drafts today).
- After a verified import, remove: Decap (`public/admin/vendor/`, `config.yml`), `functions/api/auth.js`, `functions/api/callback.js`, the `GITHUB_*` settings, and `content/insights/`. `build.mjs` reads from the export instead of the folder, with a `--local` option that reads a JSON file for offline builds and tests.

### Cloudflare settings this adds

D1 binding `DB`; R2 binding `MEDIA`; secrets `ADMIN_EMAILS`, `BUILD_TOKEN`, `DEPLOY_HOOK_URL` (or a GitHub token with workflow permission); existing `ZEPTO_*`, `MAIL_*`, `TURNSTILE_SECRET` reused.

## Decisions made by me, for you to check

- Body stored as Markdown behind a visual editor, not as HTML.
- Email one-time code, no passwords.
- Rebuild-on-publish with a one-to-two minute delay, not live database rendering.
- Scheduled posts go live within 15 minutes, not to the minute.
- Cover image required to publish; alt text required on every image.
- Version history capped at the last 30 saves per article.
- Build order: sign-in and editor and publish and migration first; images and SEO panel next; scheduling and history last.

## Details settled after review

These came out of the builder check. Where the answer is a judgement rather than a fact, it is marked as a call.

- **Editing a live article (call).** An article has a working copy and a live copy. Save and autosave only change the working copy. Publish copies the working copy to the live copy and creates a version. The export returns only live copies, so a half-finished edit can never ship by accident. "Restore version" loads an old version into the working copy; it goes live only when published again.
- **Images (call).** Images are served from `/media/<key>` (a Function reading R2) with a one-year immutable cache, so the edge serves nearly all requests. Copying images into `dist/` was rejected as heavier for little gain. Image keys are content-hashed, so they never change.
- **Build depends on the export (call).** The build retries the export three times, then fails. A failed build deploys nothing, so the last good site stays live. The cost is that an outage of the admin API also blocks code deploys; that is accepted. Cutover order: deploy the Functions and database, run the import, check the export, then switch the build.
- **Existing articles (fact).** All three files in `content/insights/` are `draft: true`, so nothing is published today and there are no live article addresses to protect. They are imported as drafts. They contain no inline images; `public/assets/uploads/` is not needed and is dropped. The site's other pages are untouched.
- **What "due" means for scheduling (call).** Articles have a status of draft, scheduled or live. After each successful deploy, a workflow step calls `POST /api/admin/deployed` with the build token. That call marks scheduled articles whose time has passed as live. The 15-minute cron triggers a deploy only if the API reports a scheduled article is past due and not yet live. Because a deploy can be queued behind another, the workflow stops cancelling in-progress runs and queues instead. Times are shown in the editor's time zone and stored as UTC.
- **Deploy trigger (call).** Publish calls GitHub `workflow_dispatch` using a fine-grained token limited to this one repository with only "Actions: write". It is held as a Cloudflare secret. If the Pages project turns out to be connected directly to GitHub, a Cloudflare deploy hook replaces it. A `wrangler.toml` with the D1 and R2 bindings is added so local development and tests can be reproduced. GitHub pauses scheduled workflows after 60 days without repository activity, so the workflow doubles as a documented risk; publishing itself does not depend on the cron.
- **Safe body content (call).** The body is limited to what the toolbar produces. Image alt text is the Markdown alt; the caption is the Markdown image title (which the existing renderer already turns into a figure caption). Divider is `---`. Raw HTML in a body is stripped before rendering, in both the preview and the build, so nothing an editor pastes can run script on the public site.
- **Who can sign in (call).** Both writers are admins. `ADMIN_EMAILS` seeds them; either can invite more people, and there is no fixed limit of two. The two roles stay in the design so a third, non-admin person can be added later.
- **Author (call).** The author is picked from a list: each person on the editors list has a display name, plus the option "Hobia". Free text is not allowed, so structured data stays consistent.
- **Redirects (call).** Changing a published article's address writes an entry to a redirects table; the build adds them to `_redirects`.

## Left to the builder

Choice of editor library and how it is bundled (it must run under the admin's own CSP and be committed or built in `npm run build`); D1 schema details; image crop UI; exact visual design of the admin (it should follow the Hobia brand already in `src/styles.css`); test strategy.
