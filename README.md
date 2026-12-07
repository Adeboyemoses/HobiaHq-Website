# hobiahq.com

The Hobia company website. Version 2, December 2026, built on the Hobia brand guidelines v1.0.

It is a static site. A small script turns the page copy and the Markdown articles into plain HTML in `dist/`, and Cloudflare Pages serves that folder. There is no database and no server to keep running. The contact form and the admin sign-in are three small Cloudflare Pages Functions.

## Important: the deploy command has changed

The old site was deployed from the repository root. This one must be **built first**, and the `dist` folder is what gets deployed.

```bash
npm install          # once
npm run deploy       # builds, then runs: wrangler pages deploy dist
```

If you run `wrangler pages deploy .` out of habit, the live site will break, because the root no longer contains an `index.html`.

## Commands

| Command | What it does |
|---|---|
| `npm run build` | Builds the public site into `dist/`. Draft articles are left out |
| `npm run build:drafts` | Same, but includes drafts so you can read them. Draft pages are marked noindex |
| `npm run preview` | Builds with drafts and serves the site locally with the functions running |
| `npm run deploy` | Builds without drafts and deploys `dist/` to Cloudflare Pages |

## What is where

| Path | What it holds |
|---|---|
| `content/insights/*.md` | The articles. One file each |
| `src/pages.mjs` | The words on Home, Companies, About, Careers and Contact |
| `src/site.mjs` | Company facts (`SITE`), the menu, the page shell, SEO tags and structured data |
| `src/styles.css`, `src/app.js` | Design and the small script for the menu, reveal and form |
| `build.mjs` | The build: pages, articles, sitemap, feed, robots.txt, llms.txt, share images |
| `public/` | Copied to the site as it is: logo files, fonts, favicons, `_headers`, `_redirects`, the admin |
| `public/admin/` | The admin screen (Decap CMS 3.19.0, kept in this repo) and its `config.yml` |
| `functions/api/waitlist.js` | The contact and careers form. Same address and settings as the old waitlist |
| `functions/api/auth.js`, `callback.js` | GitHub sign-in for the admin |
| `.github/workflows/deploy.yml` | Builds and deploys on every push to `main` |

## Publishing an article

There are two ways. Both end in the same place: a Markdown file in `content/insights/`.

### In the admin screen

1. Go to `https://hobiahq.com/admin/` and sign in with GitHub.
2. Choose **Insights**, then **New Article**.
3. Fill in the title, summary, date, topics and body. Add two or three "In short" points.
4. Leave **Draft** on and save. The article is stored but not on the website.
5. When it is ready, turn **Draft** off and save. The site rebuilds and the article is live in about a minute.

Only people with write access to the GitHub repository can sign in and publish.

### As a file

Create `content/insights/your-article-address.md`. The file name becomes the web address.

```markdown
---
title: What the reader will learn, in sentence case
description: One or two plain sentences, about 120 to 160 characters.
date: 2027-01-15
author: Olubukola Adeboye
tags:
  - Product
takeaways:
  - First point in one sentence.
  - Second point in one sentence.
draft: true
---

The article, in Markdown. Use `##` for section headings.
```

Set `draft: false` (or remove the line) and push to publish.

### The three launch drafts

`why-we-call-hobia-a-host.md`, `four-tools-no-conversation.md` and `built-for-here.md` are drafts. They are not on the public site. Read them with `npm run preview`, edit them, and turn Draft off one by one. The author is set to "Hobia". Put a person's name there only once that person has read and approved the piece.

### If every editor is deleted

The editors list lives in the database. If every editor is removed, the next login request seeds the addresses in `ADMIN_EMAILS` back in as admins, so you can always get back in.

## Setting up the admin sign-in (once, about ten minutes)

The admin needs three things: a GitHub OAuth App, two secrets in Cloudflare, and automatic deploys.

**1. Create the GitHub OAuth App.** In GitHub: Settings, Developer settings, OAuth Apps, New OAuth App.

| Field | Value |
|---|---|
| Application name | Hobia website admin |
| Homepage URL | `https://hobiahq.com` |
| Authorization callback URL | `https://hobiahq.com/api/callback` |

Create it, then generate a client secret. Keep the Client ID and the secret.

**2. Add the secrets in Cloudflare.** Pages, the hobiahq project, Settings, Variables and Secrets, Production:

| Name | Value |
|---|---|
| `GITHUB_CLIENT_ID` | the Client ID |
| `GITHUB_CLIENT_SECRET` | the client secret (as a Secret) |
| `GITHUB_SCOPE` | optional. `public_repo` if the repository is public. Leave unset for a private repository |

Redeploy after adding them.

**3. Make saving publish.** When you save in the admin it commits to GitHub. Something then has to rebuild the site. Pick one:

- **GitHub Actions (works with any Pages project).** In GitHub: Settings, Secrets and variables, Actions. Add `CLOUDFLARE_API_TOKEN` (a Cloudflare token with the "Cloudflare Pages: Edit" permission) and `CLOUDFLARE_ACCOUNT_ID`. The workflow in `.github/workflows/deploy.yml` does the rest. If your Pages project is not called `hobiahq`, add a repository variable `CF_PAGES_PROJECT` with its name.
- **Cloudflare's own GitHub connection.** Only if the Pages project was created from this repository. Set the build command to `npm run build` and the output folder to `dist`, then delete `.github/workflows/deploy.yml` so the site is not deployed twice.

`public/admin/config.yml` names the repository (`Adeboyemoses/HobiaHq-Website`) and the branch (`main`). Change both there if the repository moves.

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
- The admin sign-in could not be tested end to end here, because it needs the real GitHub OAuth App. The admin page loads and the two functions pass their tests with a simulated GitHub.
- "Launching in 2027" on the Phaneum panel and the two leadership titles on the About page should be checked before going live.
