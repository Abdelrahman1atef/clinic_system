# Quickstart: Public Site and Self-Service Onboarding (031)

Contracts: [public API](contracts/public-api.md), [clinic API](contracts/clinic-api.md), [site](contracts/landing.md).

## Run

```powershell
docker compose up -d
cd server;  npm run prisma:deploy; npm run db:roles; npm run seed; npm run dev        # API :5000 (SMTP unset → e-mails in the log/outbox)
cd client;  npm run dev                                                               # app :5173 (/signup, /invite)
cd admin;   npm run dev                                                               # console :5174 (leads, funnel)
cd landing; npm run dev                                                               # site :4321 (snapshot from :5000)
```

## Automated checks (local CI gate)

```powershell
cd landing; npm test; npm run lint; npm run build        # build runs the snapshot and the claims guardrail
cd server;  per-folder Jest (tests/public, tests/signup, tests/invitations, tests/onboarding + the full run), lint, typecheck, migration safety + drift
cd client;  npm test; npm run lint; npm run build:check
cd admin;   npm test; npm run build
```

## Scenarios

1. **Journey (US1)** — `/` (Arabic) and `/en/`: greeting, *Skip intro*, explore by body → Mouth & teeth → Periodontics
   (available) → tour → CTAs; Orthodontics (partial) shows included / not yet; Dermatology (requested) shows the request
   screen; the address carries `?s=`; JavaScript off still lists every specialty.
2. **Requests (US2)** — submit a specialty request and a demo request → console Leads shows both with consents (text
   version) and attribution; repeat → "already on the list"; 21 quick posts → 429.
3. **Classic page (US3)** — pricing equals the console's public plans; legal pages show the notice; Lighthouse mobile on
   `/` and `/en/` (performance, accessibility, SEO ≥ 90).
4. **Sign-up (US4)** — *Start free trial* → form → "check your e-mail" → open the link from the outbox/log → factor
   set-up for the new Owner → dashboard of a trialing clinic with Dentistry, a main branch, services and templates; the
   lead (source trial) is linked in the console.
5. **Checklist (US5)** — the dashboard card lists the nine items; follow each link; book the first appointment; time
   from sign-up recorded (target ≤ 15 minutes).
6. **Invitations (US6)** — Users → *Invite* → the person shows *Invited* → open the link → set a password → signed in;
   the old link after *Send again* is refused.
7. **Funnel (US7)** — click through the site; console Funnel shows the visitor steps for today.

## Recorded results

| Check | Result |
|---|---|
| Automated suites (2026-10-19) | server 374 suites / 6 642 tests (10 skipped: S3/MinIO-only, segmentation perf), one Jest process per folder, platform by file; clinic 263 files / 2 624 (1 skipped); console 27 / 224; kit 29 / 191; site 6 / 33 — all green. Server lint (2 existing warnings) and typecheck clean; migration safety OK; `prisma migrate diff` against a shadow database: no difference; client `build:check` 254.6 KB of 267 KB; console and site builds clean (claims check passes) |
| Lighthouse (mobile, `astro preview`, Playwright Chromium) | Arabic `/`: performance 94, accessibility 100, best practices 96, SEO 100 (LCP 2.7 s); English `/en/`: 97 / 100 / 96 / 100 (LCP 2.6 s). Best practices lose 4 only to the console error of the statistics call when no API is running. First run was 85 / 88: four Cairo files (≈ 93 KB each) on the LCP path — the site now maps 500/600 to the preloaded Regular/Bold files |
| Headless walk (local Chromium, own database `clinic_system_walk`, Redis DB 3) | 10/10: English home; specialty request through the browser-solved bot check → lead stored; trial link carries `s` and `lang`; sign-up form → *Check your e-mail*; the e-mailed link (token written as its SHA-256, the dev mailer keeps no link) → trialing clinic, Owner on the dashboard with the checklist; *Invite by e-mail* → *Invited* row; checklist ticks *staff*; accepting the invitation signs the person in; Arabic sign-up page and Arabic home are right-to-left. Console: only the anonymous silent-refresh 401s and a new clinic's missing logo (404) |
| Sign-up → first appointment (agent timing) | Sign-up to a signed-in Owner on the dashboard: ~8 s of scripted time. The 15-minute first-appointment target (SC-004) and the journey timing (SC-001) need real people — owner items |
