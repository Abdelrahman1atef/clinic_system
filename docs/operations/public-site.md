# Public site and self-service sign-up — operations (031)

Feature 031 (MVP v1.26 §26 G14–G26). The public site is a static bilingual Astro build (`landing/`, Arabic at `/`,
English at `/en/`) served by Caddy as a third site from the web image. It has no server of its own: its forms post to
the app host's `/api/public/*` (CORS-allowed for `PUBLIC_SITE_URL` and `CLIENT_URL`, never with credentials).

## Hosts

| Host | Caddy site | Serves |
|---|---|---|
| `APP_ADDRESS` (app.&lt;domain&gt;) | `{$SITE_ADDRESS}` | clinic app, `/api/v1/*`, `/api/public/*` |
| `ADMIN_ADDRESS` (admin.&lt;domain&gt;) | `{$ADMIN_ADDRESS}` | operator console (allowed addresses only) |
| `PUBLIC_SITE_ADDRESS` (&lt;domain&gt;, www) | `{$PUBLIC_SITE_ADDRESS:localhost:8443}` | `/srv/landing` (this site) |

Locally (no domain) the site answers on `https://localhost:8443` (Caddy's internal CA); compose publishes port 8443.

## Environment

API (`deploy/.env`, validated by `server/src/config/env.ts`):

- `PUBLIC_SITE_URL` — the site's origin: CORS for `/api/public`, links in lead e-mails (unsubscribe).
- `PUBLIC_CHALLENGE_SECRET` — **required in production**, at least 32 random characters (`openssl rand -hex 32`);
  signs the bot-check puzzles. Rotating it invalidates puzzles issued in the last five minutes only.
- `POW_MAX_NUMBER` — puzzle difficulty (default about a second of browser work).
- `SIGNUP_ENABLED` — `false` answers 404 on every `/api/public/signup*` route (the site hides *Start free trial* when
  built with `PUBLIC_SIGNUP_ENABLED=false`).
- `TERMS_VERSION`, `CONSENT_TEXT_VERSION` — bump when the terms or the consent wording change; a sign-up with an older
  terms version is refused (`terms_version`), and every lead records the consent text version it agreed to.

Web image build arguments (baked into the static build — a change needs a rebuild of the web image):

`PUBLIC_SITE_URL`, `PUBLIC_APP_URL` (trial links → `${PUBLIC_APP_URL}/signup?s=&lang=`), `PUBLIC_API_URL` (the app
origin the forms post to; also the CSP `connect-src`), `PUBLIC_SIGNUP_ENABLED`, `PUBLIC_SUPPORT_PHONE` /
`_WHATSAPP` / `_EMAIL`, `PUBLIC_BRAND_NAME` / `_AR` (placeholders until decision D12). The clinic app gets
`VITE_PUBLIC_SITE_URL` from `PUBLIC_SITE_URL` (sign-up page links to the request form, terms and privacy).

## Content: the registry snapshot

The specialty registry, request counts and plans shown on the site come from a snapshot taken at build time
(`landing/scripts/snapshot.mjs` reads `${PUBLIC_API_URL}/api/public/specialties` and `/plans`). When the API cannot be
reached during the build (the usual case inside `docker build`), the bundled `landing/src/data/snapshot.fallback.json`
is used and the build prints a warning. **After a registry or plan change in the console, rebuild the web image with
the API reachable** (or refresh `snapshot.fallback.json` from a running API and commit it):

```sh
cd landing
PUBLIC_API_URL=https://app.example.com node scripts/snapshot.mjs   # writes src/data/snapshot.json
cp src/data/snapshot.json src/data/snapshot.fallback.json          # to ship it with the next image
```

**033 — the journey reads the registry live.** The static pages (specialty pages, SEO, plans) still come from the
snapshot, but the journey on the home page reads `/api/public/specialties` once after the first paint (4-second limit,
shape check) and swaps in the current statuses, coverage and new specialties; when the API cannot be reached it keeps the
snapshot silently. The server clears its public catalogue cache on every registry or public-plan write in the console,
and both public reads answer `Cache-Control: public, max-age=60, stale-while-revalidate=300` (weak ETag, 304 when
unchanged) — a console change reaches the journey within about a minute, no rebuild. Rebuild the image only to refresh
the static pages.

### Existing databases: anchors, coverage and the not-yet catalogue (033)

The registry seed runs at every API start and is insert-only by slug. 033 adds nine regions (brain, ears-nose-throat,
heart, lungs, abdomen, kidneys, pelvis, bones-joints, mind) and twelve *requested* specialties, sets an explorer anchor
on every region and keyed coverage (the workspace cards) on Dentistry, General dentistry and Periodontics. On a database
created before 033 it **fills only what is still blank** — a region's `anchor_key` while it is null, a specialty's
coverage while the list is empty — and never touches what an operator set. To give an edited specialty the keyed cards,
pick *Shown as* for each included line in the console (Specialties → Edit → coverage).

## Tour screenshots (033)

The tour on the home page and the specialty pages shows real screenshots of the **fictional demo clinic** only (never a
real clinic's data). They are a release step, captured and committed:

```sh
npm run build -w client                      # the capture serves client/dist
cd e2e
DEMO_PASSWORD='<a strong password>' npx playwright test -c screens/capture.config.ts
cd ../landing && npm run screens:encode      # AVIF + WebP into public/screens/, manifest src/data/screens.json
```

The capture builds its own world, fresh each run (database `clinic_system_capture` dropped and recreated, Redis DB 5
emptied, API on 5056, the app on 5196 — needs
`docker compose up -d`), creates the demo clinic with its showcase story (`demo-clinic --size small --showcase --json`) and captures seven steps in Arabic and English, desktop and phone, light theme. The encoder refuses a desktop
AVIF over 60 KB or a folder over 6 MB. A step without a capture falls back to the drawn screen, captioned *Illustrative*.
Review the images before committing them (owner approval item).

## Security headers

- The app and console sites keep their header CSP. The public site sends **no CSP header**: Astro writes a
  `<meta http-equiv="content-security-policy">` into every page with the SHA-256 hashes of its inline island loaders
  (`landing/astro.config.mjs` `security.csp`). A header CSP would be intersected with it and block those loaders.
  Framing is refused with `X-Frame-Options: DENY` (a meta CSP cannot carry `frame-ancestors`).
- `/_astro/*` (content-hashed) is cached for a year; pages for five minutes; `/theme-init.js` revalidates.
- The build fails when a forbidden product claim appears in the output (`landing/scripts/check-claims.mjs`).

## Public API limits

Every write needs a solved puzzle (`GET /api/public/challenge`) and passes 20 writes an hour per address. Requests and
demos: 5 a day per contact; sign-up and new links: 3 an hour per e-mail; site statistics (`POST /events`): 300 an hour
per address, no puzzle. A refused write answers 429 with `retry_after`. Answers never echo what was typed.

## Daily job

`trials-tick` (daily) also deletes pending sign-ups kept past their 24-hour link - seven days past it, the retention clock in
`signup.service.ts` - and site events older than 13 months. A link that expired yesterday is a late return, not litter: the
row is kept so the person resumes from it with a new link instead of typing everything again.

## Checks before a release

```sh
cd landing && npm test && npm run typecheck && npm run lint && npm run build
# Lighthouse (mobile) against the built site, Arabic and English:
npx astro preview --port 4321 &
npx lighthouse http://localhost:4321/ --preset=perf --form-factor=mobile --chrome-flags="--headless" --output=json --output-path=./lh-ar.json
npx lighthouse http://localhost:4321/en/ --preset=perf --form-factor=mobile --chrome-flags="--headless" --output=json --output-path=./lh-en.json
```

Budgets: home page JavaScript ≤ 90 KB gzip and every on-demand journey chunk ≤ 35 KB gzip — `npm run build` fails
otherwise (`landing/scripts/check-budget.mjs`); Lighthouse performance, accessibility and SEO ≥ 90 on mobile.

## Pending the owner

Brand and domain (D12), real prices and which plans are public (D4), legal review of the privacy / terms / DPA drafts
(marked *pending review* on the pages), clinical review of the specialty coverage texts (D18), approval of the captured tour
screenshots, the copy of the twelve not-yet specialties, the art direction of the body figure, and the five-tester timing
of the journey.
