# hobiahq.com — Hobia Technologies

A single page, zero dependency, motion driven site for Hobia Technologies, structured for Cloudflare Pages.

```
.
├── index.html              # the whole page
├── styles.css              # design system + layout
├── app.js                  # nav, reveals, hero canvas, video scrub, form
├── assets/
│   ├── hobia-mark.svg      # logo mark (generated, recoloured to brand)
│   ├── favicon.svg         # rounded app icon version
│   ├── hobia-logo-square.svg
│   ├── hero-poster.svg     # first paint behind the hero video
│   └── og-cover.png        # 1200x630 social card
├── functions/api/waitlist.js   # Cloudflare Pages Function for the CTA form
├── _headers                # cache + security headers (incl. CSP)
├── _redirects              # www → apex, /index.html → /
├── robots.txt, sitemap.xml, site.webmanifest
└── fetch-assets.sh         # pulls the generated video + product mockups
```

## 1. Get the generated media

The hero motion video and the two product mockups were generated with Higgsfield
and currently load from the generator's CDN. Bring them in house before launch:

```bash
bash fetch-assets.sh
```

The page prefers a local file the moment it exists (`app.js` probes
`data-local` on each shot, and the video lists `/assets/hero-network.mp4`
as its first `<source>`). Nothing needs editing for the swap to happen,
though you can delete the CDN URLs from `index.html` once local copies are in.

Compress the video before shipping. The hero scrubs by seeking, so file size
is the difference between silk and stutter:

```bash
ffmpeg -i assets/hero-network.mp4 -vf scale=1280:-2 -c:v libx264 -crf 26 \
       -preset slow -an -movflags +faststart assets/hero.tmp.mp4 \
  && mv assets/hero.tmp.mp4 assets/hero-network.mp4
```

Target under 3 MB.

## 2. Deploy to Cloudflare Pages

**Dashboard route**

1. Workers & Pages → Create → Pages → Upload assets (or connect the Git repo).
2. Build command: *none*. Build output directory: `/` (this folder).
3. Deploy, then Custom domains → add `hobiahq.com` and `www.hobiahq.com`.

**CLI route**

```bash
npm i -g wrangler
wrangler pages deploy . --project-name=hobiahq
```

`functions/` is picked up automatically as Pages Functions. No build step,
no framework, no node_modules.

## 3. Wire the waitlist (optional but do it before you announce)

`POST /api/waitlist` accepts `{ email, role, source }`. Out of the box it
validates and returns 200 without storing anything. Give it somewhere to put
the data in **Pages → Settings → Functions**:

| Binding | Type | Effect |
|---|---|---|
| `WAITLIST_KV` | KV namespace | Each signup stored as `waitlist:<ts>:<email>` |
| `WAITLIST_WEBHOOK` | Secret (URL) | JSON POSTed to Slack, Zapier, or your API |

Either, both, or neither. The form never breaks on the visitor's side.

## 4. Notes on how it behaves

- **Hero.** A canvas node network paints first and always. The generated video
  layers over it in `screen` blend at 62% opacity. On desktop it is scrubbed
  frame by frame against hero scroll progress with a lerp; on touch and narrow
  screens it autoplays as a muted loop instead, because seeking on mobile is
  expensive. If the video 404s, times out, or autoplay is refused, it removes
  itself and the canvas carries the section. Nothing breaks.
- **Reduced motion.** `prefers-reduced-motion` kills the canvas, the video, the
  marquee, the counters and every reveal transition. Content stays visible.
- **Fallbacks.** Every product shot has a styled panel behind it that shows if
  neither the local nor CDN image loads. No broken image icons.
- **No runtime dependencies.** Two font requests (Fontshare for Cabinet Grotesk,
  Google for Inter Tight and JetBrains Mono), and that is the entire third party
  surface. The CSP in `_headers` allows exactly those and nothing else.
- **Accessibility.** Skip link, visible focus rings, labelled radio group,
  `aria-live` form status, semantic landmarks, no motion required to read
  anything.

## 5. Before you point the domain

- [ ] Run `fetch-assets.sh` and compress the video
- [ ] Replace the placeholder product mockups with real Phaneum and MaidTrack
      screenshots when the UI is ready. Same file names, nothing else to change.
- [ ] Confirm the market figures in the metrics band. They come from the Phaneum
      research pack dated December 2025 and are stale for a public page.
- [ ] Decide whether MaidTrack is presented under Hobia, and confirm the legal
      entity line in the footer.
- [ ] Add `/privacy` and `/terms` pages. The footer already links them.
- [ ] Set a real contact address. `hello@hobiahq.com` appears in the form's
      error path.

## Spam protection

Five layers, all live with no configuration and no friction for visitors.

| Layer | What it does |
|---|---|
| Origin check | rejects POSTs that did not come from this domain |
| Honeypot | a field named `cr_reference`, hidden with inline styles so it can never appear |
| Timing | a form completed in under 2 seconds was not completed by a person |
| Rate limit | 5 signups per IP per hour (needs `WAITLIST_KV`, tune with `RATE_MAX`) |
| Duplicate suppression | the same address twice returns success without emailing you again |

Honeypot and timing failures return **200 OK and discard**, so a bot records a success
and moves on rather than learning which check caught it.

The honeypot is hidden with inline styles rather than a CSS class on purpose. If it
depended on the stylesheet, a stale or blocked CSS file would show real visitors a
confusing "Reference" box, and anything typed into it is silently binned.

### Optional: Turnstile

Wired but off. To enable: create a Managed widget in Cloudflare → Turnstile, add the
`<div class="cf-turnstile" data-sitekey="...">` and the api.js script to the form in
`index.html`, add `TURNSTILE_SECRET` as a Production secret, redeploy. `_headers` already
allows `challenges.cloudflare.com`. If Turnstile is unreachable the Function fails open,
because losing a real signup to a network blip is worse than one spam entry.

Check any deploy with `https://hobiahq.com/api/waitlist?check=1` — the `protection`
block reports what is actually active.
