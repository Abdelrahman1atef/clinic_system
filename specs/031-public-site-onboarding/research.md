# Research: Public Site, Specialty Journey and Self-Service Onboarding (031)

Each entry: **Decision**, **Rationale**, **Alternatives considered**.

## R1 — The public site workspace

**Decision**: a new root npm workspace `landing/` with **Astro 7.3** (`astro@~7.3.0`), `@astrojs/react@~7.0.1` for
islands, `@astrojs/sitemap`, Tailwind 4 through `@tailwindcss/vite` and the shared `@clinic/ui` styles (tokens, Cairo,
base). Static output (`output: 'static'`), `trailingSlash: 'always'`, Arabic pages at the root and English under `/en/`
(Astro i18n routing with `prefixDefaultLocale: false`). Islands (`client:visible` / `client:idle`): the journey, the
request and demo forms, the tour. React 19 (same copy as the apps — the kit's single-React check).

**Rationale**: constitution 1.3.0 and LANDING §15 fix Astro + React islands; Astro 7.4.0 is four days old, 7.3.0 has had
six weeks; @astrojs/react 7.0.1 (two weeks) supports React 19.

**Alternatives**: Vite multi-page React (no static HTML per page without extra tooling); Next.js (server runtime not
wanted for a static site).

## R2 — Content and translations on the site

**Decision**: typed dictionaries `landing/src/i18n/{ar,en}.ts` (one object shape, `satisfies` the English type) — not
i18next; a parity test checks every key in both. Long copy (feature blocks, FAQ, legal) lives in the same dictionaries;
legal pages render a `PendingReview` notice. The brand name, app/API addresses and support contacts come from
`import.meta.env.PUBLIC_*` (placeholders until D12).

**Rationale**: zero runtime i18n cost on static pages; type-checked parity.

## R3 — Specialty and plan snapshot

**Decision**: `landing/scripts/snapshot.mjs` runs before `astro build` (`prebuild`): it reads
`${PUBLIC_API_URL}/api/public/specialties` and `/plans` and writes `src/data/snapshot.json`; when the API cannot be
reached it copies the committed `src/data/snapshot.fallback.json` (made from the 028 starter registry and the seeded
plans) and prints a warning, so a build never fails for want of an API. A console change needs a site rebuild
(documented in `docs/operations/public-site.md`).

## R4 — The anatomy explorer

**Decision**: a layered 2D SVG figure drawn for this project (front view, simple shapes — head, eyes, ENT, mouth,
heart, lungs, abdomen, kidneys, pelvis, bones/joints, skin toggle — plus a *Whole person* chip), each region a `<button>`
in a list order head-to-toe; hover/focus highlights with a label card; selection lists that region's specialties from the
snapshot (regions mapped by `anchor_key`). Reduced motion: no transitions. No WebGL in v1 (LANDING §15 v1).

## R5 — Bot protection without a third party

**Decision**: an ALTCHA-style proof-of-work puzzle implemented in-house (`server/src/shared/pow.ts`, no dependency):
`GET /api/public/challenge` → `{ id, algorithm: 'SHA-256', salt, challenge, max_number, expires_at, signature }` where
`challenge = sha256(salt + n)` for a random `n ≤ max_number` (default 100 000) and `signature = HMAC-SHA256(secret,
id|salt|challenge|max_number|expires_at)`. The browser (`packages/ui/src/pow.ts`, Web Crypto) finds `n`; a write sends
`{ challenge_id, number, signature, salt, challenge, max_number, expires_at }`; the server checks the signature, expiry
(5 minutes), `sha256(salt+number) === challenge`, and marks `pow:used:<id>` in Redis (`SET NX EX`). Tests set
`max_number` low.

**Rationale**: no cookies, no outside calls (PDPL D22), stateless issue, one Redis key per use.

**Alternatives**: hCaptcha / Turnstile / reCAPTCHA (third parties); the `altcha` widget package (web-component styling
outside the design system).

## R6 — Public router placement, CORS and limits

**Decision**: `server/src/public.router.ts` mounted at `/api/public` **before** the global CORS and the `/api/v1` rate
limit, with its own `cors({ origin: [PUBLIC_SITE_URL, CLIENT_URL], credentials: false })` and `express.json({ limit:
'32kb' })`. Limits through the existing `rateLimit` factory: `public-address` (20/hour per client address) on every
write, `public-contact` (5/day for requests, 3/hour for sign-ups) keyed by the normalised e-mail or canonical phone.
Envelope responses via `utils/response.ts`; no token, no audit middleware (lead events and service-recorded audit
instead).

## R7 — Requests through the lead rules

**Decision**: `public.service` maps the form to `leadService.submit({ source, contact, interest, consents: { contact,
marketing, progress, text_version: CONSENT_TEXT_VERSION }, lawful_basis: 'own_request', contact_origin: 'public_site',
attribution, request })`; "already listed" = the lead's existing specialty request for the same specialty created within
30 days (read before submit). The answer is `{ status: 'received' | 'already_listed' }` only.

## R8 — Unsubscribe

**Decision**: a token `base64url(leadId).base64url(HMAC(secret, 'unsub:' + leadId))` (no expiry; withdrawing twice is
harmless). `lead.notifyRequesters` e-mails append the link `${PUBLIC_SITE_URL}/unsubscribe/?token=…` (Arabic page) /
`/en/unsubscribe/…`. `GET /api/public/unsubscribe?token` → `{ status: 'valid' | 'invalid' }`; `POST` → withdraws
marketing and progress consents and writes a `consent` lead event.

## R9 — Site analytics

**Decision**: table `site_events`; `POST /api/public/events` accepts up to 20 events per call
(`{ name, props?, session_id, language, path }`), names allow-listed from LANDING §8 visitor events, props keys
allow-listed (`specialty`, `status`, `via`, `mode`, `region`, `step`, `cta`, `location`, `plan`, `utm_source`,
`utm_medium`, `utm_campaign`, `referrer_domain`, `device`), values ≤ 64 chars; nothing else stored (no IP, no user
agent). Daily cleanup (13 months) added to the existing daily job (`trials-tick`). The console funnel adds visitor steps
(Visit, Engaged, Specialty chosen, Fit shown / Demand captured, Proof, Intent) counted by distinct session per period
and language. The site's `track()` uses `sessionStorage` for the session id and `navigator.sendBeacon`.

## R10 — Sign-up storage and verification

**Decision**: table `pending_signups` (platform-level); the password is bcrypt-hashed at sign-up; the token is 32
random bytes base64url, stored as SHA-256; expiry 24 hours; unique on `email_normalized` (an upsert replaces).
`/signup/resend` (bot check + limits) issues a new token for the e-mail when a pending row exists and always answers
`check_email`. Verification provisions through `provisionTenant` (R11), deletes the row, and returns
`authService.signInAfterPasswordSet` (R12). The clinic slug is generated from the clinic name (transliteration-free:
`slugify`, then a random 4-char suffix on collision).

## R11 — provisionTenant for self-service

**Decision**: `provisionTenant(input, actor | null, options?: { ownerPasswordHash?: string; source?: 'console' | 'signup' })`.
With `ownerPasswordHash` the Owner gets that hash and no set-password e-mail; `source: 'signup'` sets `signup_at`, the
status history note "Created by self-service sign-up" (actor null), `channelRepository.ensureSettings(org, null)`,
`leadService.ensureForTrial(…, null)` and `link(…, null)`. The console path is unchanged. Organisation defaults for a
sign-up: type `dental_clinic` when the specialty is Dentistry or one of its children, else `clinic`; currency, timezone
and locale from the country (`SA` → SAR, Asia/Riyadh; AE → AED, Asia/Dubai; KW, QA, BH, OM, EG, JO likewise —
`shared/countries.ts` already lists dialling codes; add currency + timezone), main branch "Main branch" / code `MAIN`.

## R12 — Sessions after verification and invitation

**Decision**: extract from `resetPassword` a shared `signInAfterPasswordSet(user, ctx, meta, description)` that records
the audit, then — exactly like a reset — returns a factor challenge for a user who must set up a second factor (every
Owner, `MFA_ENFORCE_PRIVILEGED` / §6 rule 22) or opens a session. The client sign-up verify and invitation pages handle
the result like the login page (session → app; challenge → `/factor-setup`).

## R13 — Staff invitations

**Decision**: `UserStatus` gains `invited` (enum `ADD VALUE`). `POST /users/invitations` (Users Write) → user created
with a random unusable password hash, status `invited`, roles, provider flag, through the existing limit guard (users;
providers when flagged); an invitation token in Redis (`invite:<sha256>` → user id, 72 h) with the user's current token
remembered (`invite:user:<id>`) so a resend deletes the old one. `POST /users/:id/invitation` resends (only for
`invited`). `POST /api/public/invitations/accept { token, password }` → password set, status `active`, token consumed,
`signInAfterPasswordSet`. Sign-in refuses `invited` like `inactive`. User lists show *Invited*; deactivating an invited
user deletes its token. Audited by the service (`invite`, `invite_resend`, `invite_accept` descriptions).

## R14 — Onboarding checklist

**Decision**: `modules/onboarding` (routes/controller/service/repository): `GET /api/v1/onboarding` (Organization Read
— Owner and Admin) returns `{ hidden, signup_at, first_appointment_at, minutes_to_first_appointment, items: [{ key,
done, required, path }] }` with keys `profile` (`/admin/org`), `hours` and `rooms` (`/admin/branch`), `services`
(`/admin/services`), `staff` (`/admin/users`), `billing` (`/admin/billing`), `messaging` (optional,
`/admin/communication`), `first_patient` (`/patients/new`), `first_appointment` (`/appointments`); counts are cheap
`EXISTS` queries in the repository. `POST /onboarding/hide` refuses (409) until required items are done. The dashboard
shows the card for Organization Read holders while not hidden; it is not shown for clinics created before 031 (no
`signup_at`) unless items are open — simple rule: shown when `signup_at` is set and not hidden.

## R15 — First appointment time

**Decision**: `appointment.service` after a successful booking calls `onboardingService.markFirstAppointment(orgId)`
which sets `first_appointment_at` when null (single `UPDATE … WHERE first_appointment_at IS NULL`).

## R16 — Clinic app public pages and the API client

**Decision**: `client/src/api/client.ts` exports a second axios instance `publicApi` (baseURL `${VITE_API_URL
origin}/api/public`, no auth header, same envelope handling) — the only axios file stays `api/client.ts`.
`api/public.ts` holds the calls. Pages `Signup.tsx` (`/signup`), `SignupVerify.tsx` (`/signup/verify`),
`AcceptInvitation.tsx` (`/invite`) outside the app shell, on the auth layout; the shared PoW solver from `@clinic/ui`.

## R17 — Claims guardrail and Lighthouse

**Decision**: `landing/scripts/check-claims.mjs` runs after `astro build` over `dist/**/*.html` and fails on the LANDING
§14 phrases (EN and AR lists: ZATCA, Fatoora, NPHIES, HIPAA, "AI diagnosis", "mobile app", "offline", "Hijri", "hosted in",
"online payment", «فاتورة إلكترونية معتمدة», «نفيس», «تطبيق جوال», «التقويم الهجري»…), excluding the FAQ answer
that explains what is *not* supported (marked `data-claims-ok`). Lighthouse: `lighthouse` CLI with Playwright's Chromium
against `astro preview`, mobile preset, recorded in quickstart.

## R18 — Deployment

**Decision**: `deploy/web.Dockerfile` also builds `landing` (PUBLIC_* build args) into `/srv/landing`; `deploy/Caddyfile`
gets a third site `{$PUBLIC_SITE_ADDRESS:localhost:8443}` serving it (`file_server`, `try_files {path} {path}/index.html`,
404 page, long cache for `/_astro/*`, CSP without unsafe-inline scripts: Astro islands load as module files). The API
answers `/api/public/*` on the app address; the site posts there (CORS R6).
