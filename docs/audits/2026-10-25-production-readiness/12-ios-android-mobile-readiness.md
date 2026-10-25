# 12 — iOS and Android mobile readiness

**Audited commit:** `75bdd1080d12f9cae98779e3283e79a8128e84c9` (branch `042-production-readiness-audit`, = `master` + docs), 2026-10-25.

> **Mobile apps are not present in the audited commit; store release gates are future requirements.**
> Nothing in this file is a test result of an iOS or Android binary — none exists to test.

## 1. Detection (how "not present" was established)

| Search | Command / evidence | Result |
|---|---|---|
| Native / cross-platform project files | `git ls-files` filtered for `ios/`, `android/`, `mobile/`, `apps/mobile/`, `app.json`, `app.config.*`, `eas.json`, `pubspec.yaml`, `capacitor.config.*`, `ionic.config.*`, Cordova, `*.xcodeproj`, `build.gradle`, `AndroidManifest.xml` | **None** (only `tsconfig.app.json` files and `.specify/integrations/*.manifest.json`, which are Spec Kit tooling) |
| Workspaces | root `package.json` `workspaces`: `client`, `admin`, `landing`, `packages/*`; `server/` and `e2e/` standalone | No mobile workspace |
| Installable PWA | `client/public`, `admin/public`, `landing/public` hold `favicon.svg`, fonts, locales, `theme-init.js` (+ `icons.svg`, `licenses`, `screens`); no `manifest.webmanifest`, no `rel="manifest"`, no `navigator.serviceWorker` / Workbox in `client/src`, `admin/src`, `landing/src` | **Not a PWA** — no manifest, no service worker, no offline cache |
| Responsive web | `client/index.html:8`, `admin/index.html:8` viewport meta; AGENTS.md §6 requires 390 px and 1366 px layouts | **Responsive web only** |
| Product scope | `docs/saas-docs/PRODUCT_VISION.md:174` lists "patient mobile app" as later; `specs/README.md:336` and `docs/saas-docs/ROADMAP_AND_IMPLEMENTATION.md:121` forbid public-site claims about "mobile apps" | Mobile is **out of scope / proposed only** |
| Mobile-specific API pieces | No `minimum_supported_version` / version handshake, no push-notification provider, no device registration, no mobile auth transport (`grep -rn "min_supported\|minimum_supported\|api-version" server/src client/src` → nothing) | **Absent** |

| Candidate | Classification |
|---|---|
| Clinic app (`client/`) | Responsive web (browser only) |
| Operator console (`admin/`) | Responsive web (browser only, allowed addresses) |
| Public site (`landing/`) | Static responsive web |
| iOS app | **Absent** |
| Android app | **Absent** |
| PWA | **Absent** |

## 2. Per-platform decision

| Platform | Internal / beta (TestFlight, Play internal/closed) | Store release | Reason |
|---|---|---|---|
| iOS | **NOT PRESENT** | **NOT PRESENT** | No binary, no project, no signing, no store listing |
| Android | **NOT PRESENT** | **NOT PRESENT** | Same |

The absence of mobile apps does **not** make the Track A (backend/web) decision NO-GO: no document in the repository
makes a mobile app a prerequisite of the pilot or the launch (§1 above).

## 3. Mobile-to-backend dependency map (current state)

| Question | Answer at this commit |
|---|---|
| Which user groups could use a phone today | Any staff role, through the **mobile browser** (responsive web). Patients have no app or portal. |
| Clinical / financial workflows on a phone | Everything the web app allows; there is no separate mobile permission model. |
| Auth method a native app would meet | Bearer access token (15 min) in memory + refresh token **only** in an `HttpOnly`/`Secure`/`SameSite=Strict` cookie scoped to `/api/v1/auth`; `POST /auth/refresh` and `/auth/logout` also demand an allowed `Origin`/`Referer` **and** `X-Requested-With: clinic-web` (CLAUDE.md *Session model*; `server/src/middleware/security.middleware.ts`). A native client cannot use this transport as designed — a mobile auth flow (e.g. OAuth 2.0 + PKCE / platform-keystore-held refresh token, device binding, revocation) would be **new Lane-3 work (AGENTS.md H2)**. |
| Offline capability | None in any client (no service worker, no local queue). Online-only. |
| Device storage of health data | Web client keeps nothing about the session in browser storage (026); per-user UI preferences only; theme in `localStorage` (`clinic-ui.theme`). Clinical images are viewed through object URLs from authenticated downloads. |

## 4. Future acceptance criteria (FUTURE / NOT PRESENT — a roadmap, not findings)

These become gates the day a mobile client is approved. Store policies are date-sensitive: **none of the links below
was re-verified at audit time** (no binary to submit); the release owner must re-verify each before the first
submission and record the date.

### 4.1 Store policy, privacy and healthcare

| Item | iOS | Android | Owner |
|---|---|---|---|
| Review guidelines incl. medical/health claims | App Review Guidelines — https://developer.apple.com/app-store/review/guidelines/ (§1.4 physical harm, §5.1 privacy) | Developer Program Policy, Health apps declaration | Owner + legal |
| Privacy disclosure | App Store privacy "nutrition labels"; privacy manifest for SDKs | Data safety form | Owner + legal |
| Account deletion | In-app initiation path — https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion/ | In-app path **and** an external web deletion-request URL — https://support.google.com/googleplay/android-developer/answer/13327111 | Owner + legal + clinician |
| Separate concepts that must not be merged | identity deletion (035 `identities`) ≠ clinic membership removal (`users` row) ≠ tenant cancellation/deletion (034) ≠ patient clinical-record deletion (retained by law; soft delete + immutable `audit_logs`). A store "delete my account" must delete/anonymise the **identity** and end memberships, with a published retention explanation for medical, audit and financial records. | same | Legal |
| Reviewer access | Demo tenant with **synthetic data only** (`node dist/cli/demo-clinic.js` exists and refuses production) | same | Release owner |
| Permission prompts | Camera/photos (derm photographs, documents), notifications — usage strings in AR + EN | same | Engineering |

### 4.2 Build, signing, distribution

Exact source commit, version + immutable build number / versionCode, toolchain pins (Xcode / AGP / JDK / framework),
artifact digest, dSYM / ProGuard-R8 mapping upload, SBOM, binary secret scan, protected signing assets (Apple
certificates/profiles, App Store Connect API key with least role; Play App Signing + upload-key recovery plan), CI with
branch protection and approvals (note: this repository currently has **no CI gate and direct pushes to `master`** —
see `07-release-and-rollback.md`), staged channel internal QA → TestFlight / Play closed testing → production.

### 4.3 Rollout, halt, kill switch, forced upgrade

- Android: staged rollout of **updates** (illustrative 1 % → 5 % → 20 % → 100 %) with hold times and thresholds on
  crash-free sessions, ANRs, sign-in success, API 4xx/5xx by build, clinical/billing incidents; halting stops further
  distribution only — https://support.google.com/googleplay/android-developer/answer/6346149
- iOS: seven-day phased release for automatic updates (1 / 2 / 5 / 10 / 20 / 50 / 100 %), pausable, users can still
  update manually — https://developer.apple.com/help/app-store-connect/update-your-app/release-a-version-update-in-phases
- Server-side **version handshake is missing today** and must exist before the first binary: `platform`, `version`,
  `build`, `minimum_supported_version`, `recommended_version`, capability flags; soft vs hard block, pre-login support,
  cached-config TTL, offline start-up behaviour, store deep links, an escalation path for clinicians who need urgent
  record access. Existing per-clinic and global feature flags (`modules/feature-flag`, 028) can carry kill switches but
  are not keyed by client build today.
- A defective binary cannot be rolled back on devices: halt, disable the feature remotely, keep a read-only safe mode,
  ship a patched build, keep the backend compatible for the support window.

### 4.4 Device and on-device data security

Keychain / Keystore-backed refresh credentials; no PHI in logs, crash reports, analytics, screenshots, app-switcher
snapshots, notifications, clipboard or backups; platform TLS trust (no disabled validation, no cleartext); pinning only
as a threat-model decision with backup pins and rotation; verified universal/app links; session invalidation on sign-out,
role removal, password reset (035 `revokeIdentity`), tenant suspension; stale cached permissions never authoritative.

### 4.5 Stability, offline and sync

If offline editing is ever offered: durable queue, idempotency keys, ordered retries, tombstones, version conflicts with
clinician-visible review — **never last-write-wins for clinical notes, allergies, odontogram, procedures, invoices or
payments** (note the web perio grid is already last-write-wins with an "overwritten" flag, 019 — not acceptable for an
offline client). Otherwise: online-only with no false success. Device matrix, AR/EN RTL, screen reader, large text,
camera upload, weak network, process death.

### 4.6 Per-platform binary release checklist (template, all cells empty today)

| Field | iOS | Android |
|---|---|---|
| Source commit / tag | — | — |
| Version / build | — | — |
| Artifact digest | — | — |
| Signing custody owner | — | — |
| Store metadata + privacy form approved by | — | — |
| Device QA results | — | — |
| Clinical / security / legal approvals | — | — |
| Rollout plan + thresholds | — | — |
| Kill switch verified | — | — |
| Release owner / escalation | — | — |
| Status | NOT PRESENT | NOT PRESENT |
