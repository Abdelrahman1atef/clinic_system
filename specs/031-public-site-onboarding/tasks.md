# Tasks: Public Site, Specialty Journey and Self-Service Onboarding

**Input**: plan.md, spec.md, research.md (R1–R18), data-model.md, contracts/ (public-api, clinic-api, landing), quickstart.md

**Tests**: requested (constitution IX, SC-002/005/006) — tests precede the code they cover.

**Format**: `- [ ] [ID] [P?] [Story] Description`

## Phase 1: Setup

- [X] T001 Create the `landing/` workspace: `landing/package.json` (`astro@~7.3.0`, `@astrojs/react@~7.0.1`, `@astrojs/sitemap@~3.7.0`, `@tailwindcss/vite` and `tailwindcss` as in `client/`, `react`/`react-dom` as in `client/`, `@clinic/ui`; dev: `vitest`, `@testing-library/react`, `jsdom`, `oxlint`, `typescript`; scripts `dev`, `prebuild` (copy-ui-assets + snapshot), `build` (astro build + check-claims), `preview`, `test`, `lint`, `typecheck`), `astro.config.mjs` (static, `site: PUBLIC_SITE_URL`, i18n `defaultLocale: 'ar'`, `locales: ['ar','en']`, `prefixDefaultLocale: false`, `trailingSlash: 'always'`, React + sitemap integrations, Tailwind vite plugin), `tsconfig.json`, `vitest.config.ts`, `src/styles/site.css` importing `@clinic/ui/styles/index.css` with `@source` for `../src` and the kit; add `"landing"` to root `package.json` workspaces and `npm install`; add `landing/dist/`, `landing/.astro/`, `landing/src/data/snapshot.json`, `landing/public/fonts/cairo/`, `landing/public/theme-init.js` to `.gitignore`
- [X] T002 [P] Server env (`server/src/config/env.ts` + `server/.env.example`): `PUBLIC_SITE_URL` (default `http://localhost:4321`), `PUBLIC_CHALLENGE_SECRET` (required ≥ 32 chars in production, dev/test default), `SIGNUP_ENABLED` (default true), `TERMS_VERSION`, `CONSENT_TEXT_VERSION` (default `2026-10-19`); document in `deploy/env.production.example`

## Phase 2: Foundational

- [X] T003 Migrations: `server/prisma/migrations/20261019110000_user_status_invited/migration.sql` (`ALTER TYPE "UserStatus" ADD VALUE 'invited';`) and `20261019120000_public_site_onboarding/migration.sql` (organizations `signup_at`, `first_appointment_at`, `onboarding_hidden_at` timestamptz NULL; tables `pending_signups` and `site_events` with the columns, uniques and indexes of data-model.md); update `server/prisma/schema.prisma` (`UserStatus.invited`, the three columns, models `PendingSignup` → `@@map("pending_signups")`, `SiteEvent` → `@@map("site_events")`); `npx prisma generate`; confirm `tests/rls` still passes (platform-level tables are not clinic tables — add them to the rls-check allow-list of non-clinic tables if it enumerates)
- [X] T004 [P] Write `server/tests/public/pow.test.ts` (issue → solve → verify ok; wrong number, tampered salt/challenge/expiry/max, bad signature, expired, reused → refused) and implement `server/src/shared/pow.ts` (`issueChallenge({ maxNumber? })`, `verifySolution(pow)` with Redis `SET NX` use marker; `POW_MAX_NUMBER` override for tests)
- [X] T005 [P] Write `packages/ui/test/pow.test.ts` (solves a server-format challenge produced in the test with node crypto; returns `null` past `max_number`) and implement `packages/ui/src/pow.ts` (`solveChallenge(challenge, { signal? })` with Web Crypto SHA-256, yielding to the event loop every 2 000 tries); export from `packages/ui/src/index.ts`
- [X] T006 `server/src/public.router.ts` mounted in `server/src/app.ts` at `/api/public` before the global CORS and the `/api/v1` limit: own `cors({ origin: [PUBLIC_SITE_URL, CLIENT_URL], credentials: false })`, `express.json({ limit: '32kb' })`, `GET /challenge`, a `requirePow` middleware (`errors.challenge_invalid`, 400 field `pow`), limit factories `publicAddressLimit` (20/hour) and `publicContactLimit(bucket, perWindow, windowSeconds)` keyed by the normalised e-mail or canonical phone from the body; locales `errors.challenge_invalid` en/ar; test `server/tests/public/router.test.ts` (CORS headers for the site origin, no credentials header, preflight, challenge shape, 429 with `retry_after`)
- [X] T007 [P] *(done as `server/src/shared/operating-countries.ts` — `countries.ts` is generated and mirrored on the client)* `server/src/shared/countries.ts`: currency and IANA timezone for SA, AE, KW, QA, BH, OM, EG, JO (with a unit test in `server/tests/shared/countries.test.ts`)

**Checkpoint**: tables, the bot check on both sides, the public router and its limits exist.

## Phase 3: User Story 1 — Explore specialties with honest statuses (P1) 🎯 MVP

- [X] T008 [P] [US1] Tests `server/tests/public/reads.test.ts`: `GET /api/public/specialties` (regions with their specialty slugs, no *declined*, coverage shape, children, `request_count` null under 10 qualified leads and rounded down at 10+), `GET /api/public/plans` (only active public plans, bilingual names, prices as strings, limits)
- [X] T009 [US1] Implement `server/src/modules/public/{public.routes,public.controller,public.service}.ts` reads through `specialtyService` / plan repository (no Prisma in the public module), cached 10 minutes with `shared/cache.ts` (global keys, not organisation-scoped — document why in a comment); qualified count via the lead repository (`leads` at qualified or later, distinct per specialty request); T008 passes
- [X] T010 [US1] `landing/scripts/snapshot.mjs` (reads `${PUBLIC_API_URL}/api/public/specialties` + `/plans`, writes `src/data/snapshot.json`, falls back to `src/data/snapshot.fallback.json` with a warning) and the committed fallback generated from the 028 starter registry and seeded plans (via `GET` on a seeded dev API or by hand from `server/src/modules/specialty/specialty.seed.ts` + plan seed); `landing/src/data/site.ts` typed accessors (`specialties()`, `bySlug()`, `regions()`, `plans()`, `statusOf()`, `publishedForPages()` = available/partial/beta); test `landing/test/site.test.ts`
- [X] T011 [US1] Site dictionaries `landing/src/i18n/{en,ar,index}.ts` (header/footer, journey S1–S9 copy EN/AR from LANDING §5, status chips §6.2, classic page §7 headlines, FAQ, legal stubs, forms, errors) + parity test `landing/test/i18n.test.ts`; `landing/src/layouts/Base.astro` (lang/dir, title/description, canonical, hreflang ar/en/x-default, OG, Cairo preload, header/footer components, skip link) + `Header.astro`, `Footer.astro`
- [X] T012 [US1] Islands: `landing/src/islands/Journey.tsx` (states of contracts/landing.md, `?s=` in the address, returning-visitor flag, reduced motion), `BodyExplorer.tsx` (2D SVG figure, region buttons head-to-toe, label card, *Whole person* chip, keyboard/touch), `SpecialtyList.tsx`, `StatusScreen.tsx` (S5a/S5b/S5c by status, request count only when present), `Tour.tsx` (5–7 illustrative steps per available specialty built from kit-styled mock panels, keyboard + swipe, progress dots); tests `landing/test/journey.test.tsx` (skip intro, region → specialties, status → screen, URL sync, list mode), `landing/test/explorer.test.tsx` (keyboard order, aria labels)
- [X] T013 [US1] Pages: `landing/src/pages/index.astro` and `en/index.astro` (S1 text in HTML for first paint + `<Journey client:visible>` with the snapshot), `specialties/index.astro` (+ `en/`) grouped by status (no-JS fallback), `dentistry/[...sub].astro` (+ `en/`) generated for every published specialty (summary, coverage, tour, CTAs, FAQ); test `landing/test/build.test.ts` runs after build (or `astro check`-style render) asserting each page exists with lang/dir/hreflang

## Phase 4: User Story 2 — Request a specialty or a demo (P1)

- [X] T014 [P] [US2] Tests `server/tests/public/requests.test.ts`: specialty request creates a lead (source `specialty_request`, lawful basis `own_request`, `contact_origin` `public_site`, consents with `CONSENT_TEXT_VERSION`, attribution), repeat within 30 days → `already_listed`, free-text specialty, validation errors without values, no pow → 400, contact limit → 429; demo request → lead `demo_request` with a DemoRequest; nothing personal in the response bodies
- [X] T015 [US2] Implement validators + controller + service for `POST /api/public/specialty-requests` and `/demo-requests` (through `leadService.submit`, R7) with `requirePow`, address and contact limits; T014 passes
- [X] T016 [P] [US2] Tests `server/tests/public/unsubscribe.test.ts` (token from `leadService.unsubscribeToken`, GET valid/invalid, POST withdraws marketing + progress and writes a `consent` event, tampered token → 400) and implement in `lead.service.ts` (`unsubscribeToken`, `unsubscribe`) + routes; `notifyRequesters` e-mails append the unsubscribe link (update its test)
- [X] T017 [US2] Islands `landing/src/islands/RequestForm.tsx` and `DemoForm.tsx` (fields of public-api.md, progressive, inline bilingual errors, phone/e-mail one-of, consents with versioned text, background challenge solve via `@clinic/ui` `solveChallenge`, keeps values offline, thank-you state, `noindex` meta toggle), `api.ts` (fetch to `PUBLIC_API_URL`), pages `specialties/request.astro`, `demo.astro`, `unsubscribe.astro` (+ `en/`) with `Unsubscribe.tsx`; tests `landing/test/forms.test.tsx` (validation, payload shape, already-listed message, 429 message, values kept on network error)

## Phase 5: User Story 3 — Product page, pricing, legal, SEO (P2)

- [X] T018 [US3] Classic sections `landing/src/components/{Hero,ValueProps,Features,SpecialtiesGrid,Security,Pricing,Faq,FinalCta}.astro` on both home pages, `pricing.astro`, `security.astro` (+ `en/`); pricing from the plan snapshot (monthly/yearly toggle as a tiny island or CSS-only); structured data (`SoftwareApplication` with offers, `FAQPage`)
- [X] T019 [US3] Legal pages `landing/src/pages/legal/[page].astro` (+ `en/`) for privacy, terms, dpa, cookies, subprocessors with `PendingReview.astro`; `404.astro`; `public/robots.txt` (disallow nothing but the thank-you query states), sitemap integration config excluding `/unsubscribe/`
- [X] T020 [US3] `landing/scripts/check-claims.mjs` (R17 phrase lists EN/AR, `data-claims-ok` exemption) wired into `build`; test `landing/test/claims.test.ts` (fails on a planted phrase in a temp dir, passes on the built site)
- [X] T021 [US3] Token / design checks on the site: run the shared `checkTokensOnly` over `landing/src` (islands and `.astro` files — extend the scanner to `.astro`), `checkNoRawTags` for islands; test `landing/test/architecture.test.ts`

## Phase 6: User Story 4 — Start a free trial (P1)

- [X] T022 [P] [US4] Tests `server/tests/signup/signup.test.ts`: valid sign-up → `check_email`, PendingSignup stored with a bcrypt hash and hashed token, e-mail in the outbox with the link; existing user e-mail → `sign_in_instead`, no row; non-available specialty → 400 `specialty`; weak password → 400; stale terms → 400; `SIGNUP_ENABLED=false` → 404; repeat sign-up replaces the pending row; resend issues a new token and the old one fails
- [X] T023 [P] [US4] Tests `server/tests/signup/verify.test.ts`: verify provisions a **trialing** clinic (specialty primary, main branch, roles, catalogue, templates, services, `signup_at`), the Owner has the sign-up password and no set-password e-mail, a lead source `trial` linked, the pending row deleted, the answer is the factor-setup challenge (Owner must set up the second factor) — and a session when MFA enforcement is off in the test; expired/unknown token → 400; second verify → `already_verified`; provisioning failure leaves nothing behind
- [X] T024 [US4] `provisionTenant(input, actor | null, options)` in `server/src/modules/platform-tenant/platform-tenant.service.ts` (R11) + `channelRepository.ensureSettings` / `leadService.ensureForTrial` / `link` accepting a null actor; existing platform provision tests still pass
- [X] T025 [US4] `auth.service.ts`: extract `signInAfterPasswordSet(user, ctx, meta, description)` from `resetPassword` (behaviour unchanged — `tests/auth` stay green)
- [X] T026 [US4] `server/src/modules/signup/{signup.validator,signup.repository,signup.service,signup.controller}.ts` + routes on the public router (`/signup`, `/signup/resend`, `/signup/verify`), e-mail texts en/ar (`mail.signup_*`), slug generation, organisation defaults from the country (R11), daily cleanup of expired pending rows in the trials tick; T022–T023 pass
- [X] T027 [US4] Client: `publicApi` instance in `client/src/api/client.ts`, `client/src/api/public.ts`; pages `client/src/pages/Signup.tsx` (`/signup`, fields of FR-016, `?s=`/`?lang=` pre-fill, specialties from `GET /api/public/specialties` with only available/partial selectable and *Request my specialty* link otherwise, background challenge, strength hint, check-your-e-mail state with *Send again*) and `SignupVerify.tsx` (`/signup/verify?token=` → session → dashboard, challenge → `/factor-setup`, invalid → message + resend); routes in `App.tsx` outside the shell; locales en/ar; tests `client/src/test/pages/Signup.test.tsx`, `SignupVerify.test.tsx`; *Sign up* link on the login page

## Phase 7: User Story 5 — Onboarding checklist (P2)

- [X] T028 [P] [US5] Tests `server/tests/onboarding/onboarding.test.ts`: items and paths for a fresh sign-up clinic (all open), each item ticks after its data exists, `messaging` optional, hide refused (409) until required done then allowed, Organization Read only (receptionist 403), `first_appointment_at` set once by the first booking with `minutes_to_first_appointment`
- [X] T029 [US5] `server/src/modules/onboarding/*` (R14) + `appointment.service` first-appointment mark (R15); routes mounted at `/api/v1/onboarding`; audit registry entry for hide; §20 note; T028 passes
- [X] T030 [US5] Client `client/src/api/onboarding.ts` + `client/src/components/dashboard/OnboardingChecklist.tsx` on `ClinicDashboard` for Organization Read holders when `signup_at` is set and not hidden (progress bar, items with links, *Hide* when allowed); locales; test `client/src/test/components/dashboard/OnboardingChecklist.test.tsx`

## Phase 8: User Story 6 — Invite staff (P2)

- [X] T031 [P] [US6] Tests `server/tests/invitations/invitations.test.ts`: invite creates `invited` user with roles/provider flag, counted by the user limit (403 at the limit), e-mail with link in the clinic language; existing e-mail → 409; invited cannot sign in; accept sets password, activates, signs in (or factor challenge for Owner/Admin roles); token single use; resend replaces (old refused); deactivating kills the link; non-invited resend → 409; audit descriptions
- [X] T032 [US6] Implement `server/src/modules/user/user.invitation.ts` + routes/validators (`POST /users/invitations`, `POST /users/:id/invitation`) + public `POST /api/public/invitations/accept`; login refuses `invited`; user lists/filters accept `invited`; T031 passes; §20 matrix replay updated
- [X] T033 [US6] Client: `InviteUserDialog.tsx` + *Invite* button on `AdminUsers.tsx` (next to *Add User*), *Invited* status badge, *Send again* action; `AcceptInvitation.tsx` (`/invite?token=`) with the password form → session / factor set-up; `api/users.ts` (`invite`, `resendInvitation`), `api/public.ts` (`acceptInvitation`); locales; tests

## Phase 9: User Story 7 — Visitors in the funnel (P3)

- [X] T034 [P] [US7] Tests `server/tests/public/events.test.ts` (batch stored, unknown names/keys dropped, long values cut, no IP/user agent columns, 20-event cap, address limit) and the funnel visitor steps (`server/tests/leads/funnel-visitors.test.ts`): distinct sessions per step, language filter, `minutes_to_first_appointment` median
- [X] T035 [US7] Implement `server/src/modules/site-event/*`, `POST /api/public/events`, 13-month cleanup in the daily job, funnel visitor steps in the platform funnel service; admin `Funnel.tsx` shows the visitor steps (locales en/ar, test)
- [X] T036 [US7] Site `landing/src/islands/track.ts` (session id in sessionStorage, batch + sendBeacon) called from the journey, tour, forms and CTAs with the event names of data-model.md; test `landing/test/track.test.ts` (no personal data in any payload — scans props)

## Phase 10: Polish & Cross-Cutting

- [X] T037 Deploy: `deploy/web.Dockerfile` builds `landing` with PUBLIC_* args into `/srv/landing`; `deploy/Caddyfile` third site `{$PUBLIC_SITE_ADDRESS}` (static, `try_files`, `/_astro/*` long cache, 404, security headers; script CSP compatible with Astro's island loader — R18); `deploy/compose.yaml` passes the address; `server/tests/architecture/caddy-public-site.test.ts`; `docs/operations/public-site.md` (build, rebuild after registry changes, env, Lighthouse)
- [X] T038 Docs: `CLAUDE.md` 031 block + commands, `docs/rules.md` (public routes rule: no token, bot check, no echo), `phases.md` ticks (Phase 8 Public API/Public site, Phase 9 sign-up/checklist/invitations), `specs/README.md` row ✅, `docs/status-report.md` hand-off (owner: brand D12, prices D4, legal review, clinical review of coverage D18, real screenshots, five-tester timing), `docs/todo-later.md`
- [ ] T039 Local CI gate recorded in quickstart.md: landing test/lint/typecheck/build; server full suite (per folder, platform by file), lint, typecheck, migration safety + drift; client and admin suites, lint, builds; Lighthouse mobile ar/en on `astro preview` with Playwright Chromium
- [ ] T040 Headless local walk (Playwright, local Chromium): site journey, request, sign-up → verify (outbox link) → factor set-up skipped by test env? (record), checklist, first appointment timing; record in quickstart; owner walk items listed
- [ ] T041 Commit, `git merge --no-ff` into `master`, push `master` and `031-public-site-onboarding`; memory note

## Dependencies

Setup → Foundational → US1 → US2 (forms use the site shell) → US3; US4 needs T024–T025; US5 needs US4 (`signup_at`);
US6 independent after Foundational; US7 needs the site shell (T011) for tracking. Polish last.

## Parallel opportunities

T004/T005/T007; T008 with T010–T011; T014 with T017 scaffolding; T022/T023 with T027 scaffolding; T028, T031, T034
tests in parallel with client work. Never two server test processes at once.
