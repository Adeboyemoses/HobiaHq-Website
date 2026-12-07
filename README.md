# hobiahq.com

The Hobia company website. Version 2, December 2026, built on the Hobia brand guidelines v1.0.

It is a static site with a small admin. A build script turns the page copy and the published articles into plain HTML in `dist/`, and Cloudflare Pages serves that folder. Articles are written in the admin at `/admin`. They live in a Cloudflare D1 database and images live in an R2 bucket. The contact form and the admin run as Cloudflare Pages Functions.

## Deploying

The site must be **built first**, and the `dist` folder is what gets deployed. The build fetches the published articles from `/api/admin/export` with `BUILD_TOKEN`.

```bash
npm install          # once
npm run deploy       # builds, then runs: wrangler pages deploy dist
```

If you run `wrangler pages deploy .` out of habit, the live site will break, because the root has no `index.html`.

## Commands

| Command | What it does |
|---|---|
| `npm run build` | Builds the admin app and the public site into `dist/`. Needs `BUILD_TOKEN` and a live export endpoint |
| `npm run dev` | Builds from the test export in `tests/fixtures/export.json` and serves `dist/` locally with the functions running |
| `npm test` | Runs all tests |
| `npm run deploy` | Builds and deploys `dist/` to Cloudflare Pages |

## What is where

| Path | What it holds |
|---|---|
| `src/pages.mjs` | The words on Home, Companies, About, Careers and Contact |
| `src/site.mjs` | Company facts (`SITE`), the menu, the page shell, SEO tags and structured data |
| `src/styles.css`, `src/app.js` | Design and the small script for the menu, reveal and form |
| `build.mjs` | The build: pages, articles, sitemap, feed, robots.txt, llms.txt, share images |
| `shared/` | Code used by both the build and the functions: article rules, rendering, mail, sign-in, publishing |
| `functions/api/admin/` | The admin API: sign-in, editors, articles, images, publish, export |
| `functions/api/waitlist.js` | The contact and careers form |
| `admin-src/` | The admin app. `scripts/build-admin.mjs` bundles it into `dist/admin/` |
| `migrations/` | The D1 database schema |
| `scripts/` | `build-admin.mjs` and `import-articles.mjs` |
| `tests/` | The test suite |
| `public/` | Copied to the site as it is: logo files, fonts, favicons, `_headers`, `_redirects` |
| `.github/workflows/deploy.yml` | Builds and deploys on every push to `main`, then marks scheduled articles live |

## Writing an article

Markdown files are no longer the source of articles.

1. Go to `https://hobiahq.com/admin` and sign in with your email. You get a code by email.
2. Create an article, write it, and save. Saving keeps it as a draft.
3. Publish it, or schedule it for a date. The site rebuilds and the article goes live.

Only people on the editors list can sign in. If every editor is deleted, the next sign-in request adds the addresses in `ADMIN_EMAILS` back as admins.

## Cloudflare setup (about 20 minutes)

Do these in order. Steps 1 to 4 are safe to do before anything changes on the live site.

**1. Create the database.**

```bash
npx wrangler d1 create hobiahq-admin
```

Paste the `database_id` it prints into `wrangler.toml`, replacing `REPLACE_WITH_ID`.

**2. Create the image bucket.**

```bash
npx wrangler r2 bucket create hobiahq-media
```

**3. Apply the migrations to the live database.**

```bash
npx wrangler d1 migrations apply hobiahq-admin --remote
```

**4. Bind and configure the Pages project.** In Cloudflare: Pages, the hobiahq project, Settings.

Bindings:

| Type | Name | Points to |
|---|---|---|
| D1 database | `DB` | `hobiahq-admin` |
| R2 bucket | `MEDIA` | `hobiahq-media` |

Variables and secrets (Production):

| Name | Type | Value |
|---|---|---|
| `ADMIN_EMAILS` | text | The two writers' emails, separated by commas |
| `BUILD_TOKEN` | secret | Run `openssl rand -hex 32`. Use the same value in GitHub secrets |
| `GITHUB_REPO` | text | `Adeboyemoses/HobiaHq-Website` |
| `GITHUB_DEPLOY_TOKEN` | secret | A fine-grained GitHub token for this one repository, with only "Actions: Read and write" |
| `ZEPTO_TOKEN`, `MAIL_FROM`, `MAIL_TO` | as before | Already set for the contact form. See the form section below |
| `TURNSTILE_SECRET` | secret | New for the admin sign-in. Also used by the form |
| `TURNSTILE_SITE_KEY` | text | The Turnstile site key. Also set it as `TURNSTILE_SITE_KEY` at build time (or in `src/site.mjs`) for the forms |
| `ZEPTO_HOST` | text | Optional |

Do **not** set `ENVIRONMENT=dev` in production. It switches off the protections used for local work.

In GitHub, add the repository secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `BUILD_TOKEN` (the same value as in Cloudflare).

**5. Cut over, in this order.** The build needs the export endpoint, so the functions must be live before the new build runs.

1. From this branch, put the functions live. The normal build cannot run yet, because the export endpoint does not exist. Build from an empty export instead. This loses nothing, because every existing article is a draft.

   ```bash
   echo '{"generated_at":1,"articles":[],"redirects":[]}' > /tmp/empty-export.json
   node scripts/build-admin.mjs && node build.mjs --local /tmp/empty-export.json
   npx wrangler pages deploy dist
   ```

2. Import the old articles as drafts: `node scripts/import-articles.mjs --remote`
3. Check the export works. It should print JSON with an `articles` list:

   ```bash
   curl -H "Authorization: Bearer $BUILD_TOKEN" https://hobiahq.com/api/admin/export
   ```

4. Merge to `main`. The workflow builds from the export and deploys.

**6. First sign-in.** Open `https://hobiahq.com/admin`, enter an address from `ADMIN_EMAILS`, then enter the code that arrives by email.

**7. Clean up after the cutover.** Once the production import is confirmed in the admin, delete `content/insights/` and remove `gray-matter` from `package.json`. Delete `scripts/import-articles.mjs` and `tests/import.test.mjs` too, because they need both.

### The three launch drafts

`why-we-call-hobia-a-host`, `four-tools-no-conversation` and `built-for-here` are imported as drafts. Open them in the admin, edit them and publish them one by one. The author is set to "Hobia". Put a person's name there only once that person has read and approved the piece.

## The form

`/api/waitlist` keeps its address, its KV namespace and its mail settings, so nothing in Cloudflare needs to be set up again. It now takes a name and a message as well as an email and a role.

Health check, as before: `https://hobiahq.com/api/waitlist?check=1`

Protection: origin check, hidden honeypot field, timing check, per-address rate limit, a link-count check on messages, and Turnstile if `TURNSTILE_SECRET` is set. A second message from the same email address is always delivered.

## Search engines

Every page has its own title and description, a canonical address, Open Graph and X card tags, and structured data (Organization, WebSite, breadcrumbs, and BlogPosting on articles). The build writes:

- `/sitemap.xml`, with the last-changed date on articles
- `/insights/feed.xml`, an Atom feed with full text
- a share image for the site and one for each article, in `/assets/og/`

After the first deploy, do these once:

1. **Google Search Console.** Add `hobiahq.com` as a domain property and submit `https://hobiahq.com/sitemap.xml`.
2. **Bing Webmaster Tools.** Import the site from Search Console and submit the same sitemap. Bing's index also feeds several AI assistants.
3. Set `linkedin` in `src/site.mjs` to the company page address, so the structured data links the two.

## AI assistants and crawlers

The site is built so an AI assistant can read it without running any script:

- All content is in the HTML. Nothing is loaded by JavaScript.
- `/robots.txt` names the main AI crawlers one by one and allows them.
- `/llms.txt` is a short plain-text map of the site. `/llms-full.txt` is every page and article in one file.
- Every article has a Markdown copy at `/insights/<address>.md`, linked from the page.
- Articles carry an "In short" box and clear dates, author and topics, which makes them easier to quote correctly.

**One setting decides the policy.** In `src/site.mjs`, `allowAiTraining` is `true`: every crawler may read the site, including those that collect training data. Set it to `false` to keep search and live answers open while refusing training crawlers.

**Check Cloudflare, or none of this matters.** Cloudflare can block AI crawlers before they reach the site, whatever `robots.txt` says. In the Cloudflare dashboard for hobiahq.com:

- **AI Crawl Control**, Crawlers tab: every crawler you want should say Allow.
- **Security, Settings, Bot traffic, "AI Crawler and Agent access policies":** Search, Agent and Training should not be set to Block, and "Enable Bot Preference Sync" should be off. If it is on, Cloudflare adds its own rules to the top of `robots.txt` and they override the ones in this repository.

A plain statement about `llms.txt`: it is a proposed convention, and the large AI companies have not committed to reading it. It costs nothing to publish. What reliably helps is the rest of this list: content in plain HTML, crawlers allowed, structured data, and articles worth quoting.

## Changing things

- **Company facts** (address, phone, email, descriptor): `SITE` in `src/site.mjs`. They flow into every page, the footer, the structured data and `llms.txt`.
- **Page copy:** `src/pages.mjs`.
- **Menu:** `NAV` in `src/site.mjs`.
- **Colours and type:** `src/styles.css`. The values are the brand tokens from `Brand Documents/03_Guidelines/hobia-tokens.css`.
- **Redirects and security headers:** `public/_redirects` and `public/_headers`.

## Known gaps

- There is no privacy notice page. The form collects names and email addresses, so one should be written and reviewed by counsel before launch.
- The admin sign-in and the publish flow are tested with a simulated database and mail service. Try them once on the real site after the cutover.
- "Launching in 2027" on the Phaneum panel and the two leadership titles on the About page should be checked before going live.
