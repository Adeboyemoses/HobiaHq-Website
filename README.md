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
| `npm run deploy` | Builds and deploys `dist/` to production (`--branch=main`) on the Pages project `hobiahq` |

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

Each person's name on the Editors page is the author shown on the articles they create. People added from `ADMIN_EMAILS` start with the part of their email before the @ as their name, so an admin should use **Rename** on the Editors page to set real names before anyone publishes. Renaming does not change articles already written: their author is set in each article.

Only people on the editors list can sign in. If every editor is deleted, the next sign-in request adds the addresses in `ADMIN_EMAILS` back as admins.

### If an editor is locked out of sign-in

Each address can ask for a sign-in code 5 times an hour, and every request counts, even one that sends nothing. Someone else who keeps asking for codes for an editor's address can therefore stop that editor getting a code for up to an hour at a time, again and again. Five wrong codes also lock the current code until it expires (10 minutes). Each network address (IP) is also limited to 5 code requests and 30 code checks an hour.

To unlock everyone at once, run this against the live database. It clears the sign-in counters and any pending codes. It does not sign anyone out.

```bash
npx wrangler d1 execute hobiahq-admin --remote --command "DELETE FROM rate_limits WHERE key LIKE 'issue:%' OR key LIKE 'login:%' OR key LIKE 'verify-ip:%'; DELETE FROM login_codes;"
```

If it keeps happening, look in the Cloudflare logs for where the requests come from and block that address in the Cloudflare WAF.

## Cloudflare setup (about 20 minutes)

Do these in order. Steps 1 to 4 are safe to do before anything changes on the live site.

**1. Create the database.**

```bash
npx wrangler d1 create hobiahq-admin
```

Paste the `database_id` it prints into `wrangler.toml`, replacing `REPLACE_WITH_ID`, and **commit** `wrangler.toml`. The GitHub workflow deploys from the committed file, so the real id must be committed before step 5.1 and before the merge in step 5.4. (The id is not a secret.)

**2. Create the image bucket.**

```bash
npx wrangler r2 bucket create hobiahq-media
```

**3. Apply the migrations to the live database.**

```bash
npx wrangler d1 migrations apply hobiahq-admin --remote
```

**4. Bindings and settings.** `wrangler.toml` is the source of truth for this Pages project, so the bindings and plain settings live there, not in the dashboard.

**First, before any deploy from this branch, copy what the dashboard holds today.** Once a deploy uses `wrangler.toml`, bindings and plain-text variables that exist only in the dashboard stop applying. The contact form depends on some of them.

1. Open Pages, hobiahq, Settings, Bindings and Settings, Variables and Secrets. Or, **from an empty folder outside this repository**, run `npx wrangler pages download config hobiahq`: it writes a `wrangler.toml` built from the dashboard into the current folder, and run inside the repository it would replace the committed file. Copy values across by hand; never copy that downloaded file over this one.
2. Copy the id of the existing `WAITLIST_KV` namespace into the commented `[[kv_namespaces]]` block in `wrangler.toml` and uncomment it. Use the real id; do not create a new namespace.
3. For every **plain-text** variable listed there (for example `MAIL_FROM`, `MAIL_TO`, `ALLOWED_ORIGIN`, `RATE_MAX`, `MAIL_CONFIRM`, `WAITLIST_WEBHOOK`): copy non-sensitive ones into `[vars]` in `wrangler.toml`, and set anything sensitive again as a Secret. Variables already of type Secret keep working.
4. Commit `wrangler.toml`.

After the first deploy, check Settings, Bindings shows `WAITLIST_KV` (as well as `DB` and `MEDIA`), and that `https://hobiahq.com/api/waitlist?check=1` reports `"kv": { "bound": true, ... }`.

Then:

- The `DB` (D1) and `MEDIA` (R2) bindings are already declared in `wrangler.toml`. Make sure `database_id` is the real one from step 1. Do not add these bindings in the dashboard.
- Plain settings go in the `[vars]` table of `wrangler.toml`: `GITHUB_REPO` is already set to `Adeboyemoses/HobiaHq-Website`, and `TURNSTILE_SITE_KEY` is already set to the public site key used in `src/site.mjs`, so the admin sign-in shows the check by default. Change it only if you use a different Turnstile widget.
- Anything sensitive or per person is a **Secret**. Set each in the dashboard (Pages, hobiahq, Settings, Variables and Secrets, type Secret) or with `npx wrangler pages secret put NAME --project-name hobiahq`.

| Name | Where it goes | Value |
|---|---|---|
| `GITHUB_REPO` | `wrangler.toml` `[vars]` | `Adeboyemoses/HobiaHq-Website` |
| `TURNSTILE_SITE_KEY` | `wrangler.toml` `[vars]` | Already set: the public site key, the same as in `src/site.mjs` |
| `ADMIN_EMAILS` | Secret | The two writers' emails, separated by commas |
| `BUILD_TOKEN` | Secret | Run `openssl rand -hex 32`. Use the same value in GitHub secrets |
| `GITHUB_DEPLOY_TOKEN` | Secret | A fine-grained GitHub token for this one repository, with only "Actions: Read and write". It expires: see below |
| `ZEPTO_TOKEN`, `MAIL_FROM`, `MAIL_TO` | Secret (or `[vars]` for the two addresses) | Already used by the contact form. If the dashboard holds them as plain text, copy them first (see above): plain-text dashboard variables stop applying after the first deploy |
| `TURNSTILE_SECRET` | Secret | The Turnstile secret key. Also used by the form |
| `ZEPTO_HOST` | Secret | Optional |

**The deploy token expires.** Fine-grained GitHub tokens have an expiry date. Write the date down where the team will see it, for example in the password manager entry and a calendar reminder a week before. When it expires, Publish still saves the article but the site is not rebuilt, and the editor shows "The site rebuild could not be started". To rotate: in GitHub, Settings, Developer settings, Fine-grained tokens, regenerate the token (or make a new one with the same single-repository "Actions: Read and write" access), then replace the `GITHUB_DEPLOY_TOKEN` secret with `npx wrangler pages secret put GITHUB_DEPLOY_TOKEN --project-name hobiahq` (or in the dashboard). Publish anything again, or run the Deploy workflow by hand, to rebuild.

Do **not** set `ENVIRONMENT=dev` anywhere in production. It switches off the protections used for local work.

The Turnstile site key is needed twice. At run time the admin sign-in reads it from `[vars]`. At build time the contact forms read `TURNSTILE_SITE_KEY` from the environment. Add it as a GitHub Actions repository variable named `TURNSTILE_SITE_KEY`. The workflow passes it to the build. If the variable is empty, the build uses the key written in `src/site.mjs`.

In GitHub, also add the repository secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `BUILD_TOKEN` (the same value as in Cloudflare).

**Preview deployments share these bindings.** `wrangler.toml` has no `[env.preview]`, so a preview deploy (any branch other than `main`) uses the same database, image bucket and KV namespace as the live site. Do not try destructive things (deleting articles or editors, unpublishing) on a preview branch.

**5. Cut over, in this order.** The build needs the export endpoint, so the functions must be live before the new build runs.

1. From this branch, put the functions live. The normal build cannot run yet, because the export endpoint does not exist. Build from an empty export instead. This loses nothing, because every existing article is a draft.

   ```bash
   echo '{"generated_at":1,"articles":[],"redirects":[]}' > /tmp/empty-export.json
   node scripts/build-admin.mjs && node build.mjs --local /tmp/empty-export.json
   npx wrangler pages deploy dist --project-name=hobiahq --branch=main
   ```

   This deploy goes to **production on purpose**, from your branch, so the functions exist on hobiahq.com. `--branch=main` is what makes it production. Without it wrangler makes a preview and the export check below fails. The project name must match your Pages project (the workflow uses the `CF_PAGES_PROJECT` variable, default `hobiahq`).
   After this deploy, open Settings, Bindings in the Pages project and confirm `DB`, `MEDIA` and `WAITLIST_KV` are listed, and that `curl "https://hobiahq.com/api/waitlist?check=1"` shows `"kv": { "bound": true, ... }`.

2. Import the old articles as drafts: `node scripts/import-articles.mjs --remote`
3. Check the export works. It should print JSON with an `articles` list:

   ```bash
   curl -H "Authorization: Bearer $BUILD_TOKEN" https://hobiahq.com/api/admin/export
   ```

4. Merge to `main`. The workflow builds from the export and deploys.

**Check it worked.**

```bash
curl "https://hobiahq.com/api/waitlist?check=1"
curl -H "Authorization: Bearer $BUILD_TOKEN" https://hobiahq.com/api/admin/export
```

The first is the form health check. The second prints JSON with an `articles` list.

**6. First sign-in.** Open `https://hobiahq.com/admin`, enter an address from `ADMIN_EMAILS`, then enter the code that arrives by email.

**7. Clean up after the cutover.** Once the production import is confirmed in the admin, delete `content/insights/` and remove `gray-matter` from `package.json`. Delete `scripts/import-articles.mjs` and `tests/import.test.mjs` too, because they need both.

### The three launch drafts

`why-we-call-hobia-a-host`, `four-tools-no-conversation` and `built-for-here` are imported as drafts. Open them in the admin, edit them and publish them one by one. The author is set to "Hobia". Put a person's name there only once that person has read and approved the piece.

## The form

`/api/waitlist` keeps its address, its KV namespace and its mail settings, but because `wrangler.toml` now owns the project's bindings, the `WAITLIST_KV` id and any plain-text mail settings must be copied into it before the first deploy (step 4). It now takes a name and a message as well as an email and a role.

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

## Scheduling

In the editor, pick a date and time next to Publish and choose Schedule. The time is in your own time zone and is stored in UTC. The article stays private until then. Cancel schedule turns it back into a draft.

A GitHub workflow (`.github/workflows/scheduled-publish.yml`) runs every 15 minutes and asks the admin whether any scheduled article is due. If one is, it starts the Deploy workflow, which publishes it and then tells the admin it is live. So a scheduled article goes live within about 15 minutes after its time, plus the build time (about two minutes). It needs the same `BUILD_TOKEN` secret as the deploy.

Things to know:

- Publishing right now never depends on this workflow. The Publish button starts a deploy by itself.
- GitHub pauses scheduled workflows in a repository with no activity for 60 days (it emails the repo admins). Scheduled articles would then wait. To resume: GitHub > Actions > "Scheduled publish" > Enable workflow, or push any commit. Run it by hand any time with "Run workflow".
- Do not remove `workflow_dispatch` from `deploy.yml`; the scheduler uses it.
- `POST /api/admin/deployed` (which marks due articles live) accepts only `Authorization: Bearer $BUILD_TOKEN`, never a signed-in session. `GET /api/admin/export` and `GET /api/admin/due` accept either.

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
