# Project audit — engineering, security, data integrity, performance, QA and UX (2026-10-19 → 2026-10-20)

> Whole-system audit of the clinic SaaS monorepo after feature 032 (subscription billing) merged: server (Express 5 +
> Prisma 5 + PostgreSQL with forced row-level security), clinic app, operator console, public site, shared kit, deploy
> and CI. Branch `bugfix/project-audit` (git worktree `clinic_system-audit`), rebased on `master` `f946761` (after 033 merged; first based on `2faa7c0`, after 032). Every finding
> below was re-read in the code by the main agent (file:line), and every defect fixed in this pass has a test that fails
> on the code before the fix (red proof recorded per fix). This report does **not** claim the system is secure or
> production-ready — it records what was checked, what was found, what was fixed and what remains.

**Contents** — A. Summary · B. Architecture and trust boundaries · C. Findings register · D. OWASP / API Top 10 ·
E. Role × resource notes · F. User journeys · G. Performance · H. UX and accessibility · I. Edge cases × tests ·
J. Roadmap · K. Implementation summary · L. Release readiness and limitations · **M. Feature 034 review and second
live walk (2026-10-22)**.

---

## A. Summary

| | Count |
|---|---|
| Findings in the register (section C), each re-read in the code | 52 |
| P1 fixed | 9 — audit trails skipped by URL case (×2), Admin → Owner takeover, backups failing since 028, double subscription charge, invoice numbered twice, provider day off bookable, report period freezing the API, users page with no deactivate |
| P2 fixed | 35 |
| P3 fixed (the owner-approved small set and two found on the way) | 6 |
| P2 left as proposals (need a business decision) | 2 — AUD-10, A8-2 |
| P3/P4 recorded as proposals (section J) | about 40 — from the reviews; items not re-verified line by line are marked as such in the review notes |
| Corrected or rejected claims | 3 (C.4) |
| Live-walk findings (section F) | 22 — 16 fixed in code (one P1: W-09), 1 fixed in the docs, 4 proposals, 1 owner decision (W-05) |
| Codex follow-ups merged (section K) | 3 — toast close/pause, page language before first paint, 6to4/Teredo/NAT64 outbound guard |
| Spec amendment | MVP **v1.29** — §6 rule 26 (Owner accounts, Owner-only grants, lower-case e-mail), §7 rule 8 + §20 note (a) (clinical continuity on the patient hub), App. B webhook limits |

**The three most serious problems found**, all fixed:

1. **The immutable audit trails could be skipped by changing URL case.** Express 5 matches routes case-insensitively,
   while the clinic audit planner, the platform audit and the support-session deny list matched paths exactly:
   `PUT /api/v1/Patients/:id` changed the record and wrote no audit entry; a support session could reach `/USERS`.
   Fixed by case-sensitive routing everywhere (+ an architecture test refusing a router without it).
2. **Production backups could not run since feature 028.** `pg_dump` ran as the API role, which row-level security
   stops; every hourly backup failed, and the restore check counted the *live* database. Fixed (bypass role, verified).
3. **An Admin could take over the Owner account** (set the Owner's password/e-mail, reset their second factor) and give
   any role the Owner-only *Subscription* / *Support access* grants. Fixed after a spec amendment (§6 rule 26).

Money: the subscription billing of 032 could charge a card twice, number one invoice twice (corrupting the ZATCA chain
counter), refund twice, leave a phantom transfer payment, give a free period after a gateway time-out, and bring an
operator-cancelled clinic back to life. All fixed with forced-interleaving tests (13 of 14 fail on the old code).

---

## B. Architecture and trust boundaries

```
Internet ──► Caddy (TLS, CSP/HSTS, 3 sites)
              ├─ app host    ─► web (clinic SPA)  + /api/* ─► API (Express 5)
              ├─ admin host  ─► console SPA       + /api/v1/platform/* (allowed addresses) ─► API
              └─ public site ─► landing (Astro static) ── /api/public/* (own CORS, proof-of-work, limits) ─► API
API ─► PostgreSQL 15 as clinic_app (FORCE RLS, app.organization_id per transaction)
    ─► PostgreSQL as clinic_bypass (audited cross-organisation reads: jobs, console, webhooks, CLIs)
    ─► Redis (sessions, rate limits, locks, BullMQ queues, caches — every key org-prefixed)
    ─► S3/MinIO or local storage (documents, images — streamed through the API, no public links)
    ─► Meta WhatsApp / SMS / SMTP (per-clinic sealed credentials) · payment gateway (sandbox until D7) · ZATCA (sandbox)
Backup container ─► pg_dump as clinic_bypass ─► age-encrypted ─► rclone off-site
```

| Boundary | Control | Audit result |
|---|---|---|
| Browser → clinic API | JWT (15 min) + `HttpOnly`/`SameSite=Strict` refresh cookie, same-site check on refresh/logout | Sound; refresh limiter ran *before* the same-site check and sign-in accepted HTML forms (A1-3, fixed) |
| Clinic API → data | RLS per organisation, Prisma only in repositories, §20 permission matrix | Sound (§20 replay 1,476 assertions green); URL-case bypass of the *audit* layer (AUD-01, fixed) |
| Platform realm | Own secret/audience/cookie, TOTP or passkey, step-up, allowed addresses (API + Caddy) | Caddy check missing on the clinic host (AUD-06, fixed); console idle timeout never fired (A11a-1, fixed) |
| Webhooks (WhatsApp, payments) | HMAC over raw bytes, recorded once by event id | No rate limit, refused callbacks stored without bound (AUD-23, fixed); STOP lost on a disabled channel (A11a-4, fixed) |
| Public API | Own CORS, PoW, per-address limits | Sound for the reviewed scope |
| Jobs and CLIs | Run as each organisation; bypass client allow-listed by test | Billing run lock never extended; renewal not idempotent (AUD-17, fixed) |
| Secrets | Envelope encryption (master key file, key ids), rotation CLI | Rotation skipped staff second factors and saved cards (A11a-5, fixed) |
| Backups | age public key on server, private key offline | Dump role (AUD-07, fixed); documents mirrored unencrypted (AUD-10, owner decision) |

---

## C. Findings register

Severity: **P1** exploitable or money/data loss · **P2** a real defect users will hit · **P3** minor or edge ·
**P4** cosmetic. Status: **Fixed** (commit) · **Proposal** (section J).

### C.1 Security and access control

| ID | P | Finding (evidence) | Status |
|---|---|---|---|
| AUD-01 | P1 | Clinic audit trail skipped by URL case — Express 5 routes case-insensitively, `audit.constants.ts` resource lookup was exact; `PUT /api/v1/Patients/:id` wrote nothing | Fixed `1b6eafc` |
| AUD-02 | P1 | Platform audit skipped by URL case (`platform-audit.middleware.ts` `pathOf`, registry regex) | Fixed `1b6eafc` |
| AUD-03 | P2 | Support-session deny list bypassed by URL case (`/USERS`, `/Roles`, exports from read-only sessions) | Fixed `1b6eafc` |
| AUD-18 | P1 | Admin → Owner takeover: Users Write set any user's password/e-mail/status; MFA reset of any other user (`user.service.ts`, `mfa.controller.ts`) | Fixed `e347221` + spec §6 rule 26 |
| AUD-19 | P2 | Owner-only grants (`subscription:*`, `support_access:*`) assignable to any role, directly or by copying a role | Fixed `e347221` |
| AUD-04 | P2 | E-mail identity case-sensitive: failed sign-ins, a second account for the same mailbox | Fixed `e347221` |
| AUD-05 | P2 | Account enumeration by timing (2026-10 review F3): unknown e-mail skipped bcrypt; forgot-password awaited the mail only for real accounts | Fixed `e347221` |
| AUD-22 | P2 | Lock-out and the per-address sign-in limit were check-then-increment: a parallel burst had every guess checked (passwords, and TOTP codes once the password is known) | Fixed (attempt slots taken before the check) |
| AUD-21 | P2 | A malformed `%`-escape crashed the API (`decodeURIComponent` in the platform audit's `finish` listener → uncaught `URIError`); the router's `URIError` answered 500 + an error-tracking event | Fixed `47acd9c` |
| AUD-06 | P2 | Platform API proxied on the clinic host (`@api` before the platform 404 in Caddy's exclusive group) | Fixed `98bbb6d` |
| AUD-23 | P2 | Webhooks unlimited (mounted before the `/api/v1` ceiling); each refused payment callback inserted a row | Fixed (per-address bucket, capped refused rows) |
| A1-3 | P3 | Refresh limiter before the same-site check; sign-in accepted HTML forms — any page could lock a clinic's NAT address out | Fixed (JSON-only sign-in, check order) |
| A11a-1 | P2 | Console idle timeout never fired — every token refresh re-armed the idle marker (§25 P1) | Fixed |
| A11a-5 | P2 | Key rotation skipped `users.totp_secret` and saved card tokens → after dropping the old key, staff second factor = 500 and renewals see "no card" | Fixed |
| A3-3 / A6-01 | P2 | Opening a patient's hub (`GET /patients/:id/summary`, the record + clinical parts) left no audit entry (§17) | Fixed (`readSubs`) |
| A7-01 | P2 | `a[4294967294]` multipart field name built a 2³²-length sparse array and hung the request | Fixed `47690f5` |
| F1 (2026-10) | P3 | Clinical CSV exports without the formula guard | Fixed |
| P3 | P3 | `?payment=` pasted into the API path (client-side path traversal) | Fixed `48f3c35` |
| P3 | P3 | Invitation link read-then-delete: two parallel accepts both set a password | Fixed (`GETDEL`) |
| P3 | P3 | `.gitignore` missed `.env.production` / `.env.local` in workspaces | Fixed |

### C.2 Data integrity and money

| ID | P | Finding (evidence) | Status |
|---|---|---|---|
| AUD-11 | P1 | Subscription charged twice: off-session retry, card-setup retry, operator retry and the Owner's checkout raced; `markInvoicePaid`=false ignored; `change()` unlocked (double submit → two proration charges) | Fixed `4f1874c` |
| AUD-12 | P1 | Platform invoice issued twice → two PINV numbers / ICV slots for one invoice (status checked outside the numbering transaction); credit notes could exceed the invoice | Fixed `4f1874c` |
| AUD-16 | P2 | Operator refund read-check-write (two refunds, one recorded); mark-paid created the payment before the conditional mark (phantom payment); void unconditional; `applyFailed` overwrote a concurrent payment | Fixed `4f1874c` |
| AUD-17 | P2 | Renewal not idempotent (no per-period invoice), run lock never extended | Fixed `4f1874c` + partial unique index migration |
| A12-01 | P2 | Billing moved an operator-cancelled clinic back to active / past due / suspended; its Owner could still pay | Fixed `4f1874c` |
| A12-02 | P2 | A gateway exception during renewal left the period advanced with an unpaid invoice (free period) | Fixed `4f1874c` |
| AUD-13 | P2 | Appointment move checked conflicts then wrote with no lock; optimistic lock check-then-write | Fixed (`updateLocked`) |
| AUD-14 | P2 | App-client queries inside interactive transactions take a second pooled connection (billing settle, booking conflict check) | Fixed on money and booking paths; detector reports the rest (J) |
| AUD-15 | P2 | Patient-import retry after a stop between chunk commit and progress save re-created the chunk | Fixed (progress in the chunk's transaction) |
| A3-1 | P2 | Import undo ignored perio/microbiology/clinical-import/campaign rows (delete refused) and wrote a false "deleted" audit entry per patient first | Fixed |
| A3-2 | P2 | Import preview > ~6,500 rows passed Postgres's 32,767 bind limit (500) | Fixed (batched look-up) |
| A2-1 | P1 | A scheduled provider's day off was bookable (empty weekday = "no schedule") | Fixed `6e37f23` |
| A10-01 | P1 | Year-9999 report period looped forever on the event loop (API frozen for every clinic) | Fixed `44ae754` |
| A1-7 | P2 | Time zone not validated; one bad clinic aborted the overdue sweep for all | Fixed `b16a08a` |
| A9-1 | P2 | Campaign delivery failures alerted the creator one notification per message | Fixed `d1b7f0c` |
| A5-01 | P2 | Perio assessment suggested *Health* when pockets > 3 mm had no gingival margin, or bleeding was missing (§10 P19) | Fixed (no suggestion, missing input named) |
| P3 | P3 | Consent change wrote every flag back: a STOP landing mid-change was undone | Fixed |

### C.3 Operations, product and UX

| ID | P | Finding (evidence) | Status |
|---|---|---|---|
| AUD-07 | P1 | Backups failed since 028 (`pg_dump` as `clinic_app` under FORCE RLS — reproduced); restore verification read the live database | Fixed `cca4b8b` |
| AUD-08 | P2 | E2E harness and CI backup drill could not boot since 028 (superuser `DATABASE_URL`, `/0` allowed range, missing bypass/migration URLs, role passwords, challenge secret; drill `JWT_SECRET` containing "secret"); 3 specs matched no Playwright project | Fixed (env + `platform` project) — not run, see L |
| AUD-09 | P2 | Modal closed when a text selection ended outside it (typed input lost) | Fixed `a28971b` |
| AUD-20 | P2 | Hub scopes inconsistent (timeline ignored own scope, summary applied it; appointment items without a permission; Accountants saw appointments) | Fixed + spec v1.29 continuity |
| A1-1 | P1 | No way to deactivate/reactivate staff from the Users page | Fixed `069a841` |
| A1-2 / A13-02 | P2 | Any refresh failure (deploy restart, 429, network) signed everyone out | Fixed `0333343` |
| A13-01 | P2 | Combobox Enter picked a result of the previous search (wrong finding added) | Fixed `beb0c45` |
| A13-03 | P2 | `ar-SA` dates rendered Hijri in many browsers (61 files) | Fixed `f96dc27` |
| A6-02 | P2 | JSON/FHIR clinical exports fetched and audited but never saved; cohort page offered FHIR the server refuses | Fixed `ed4dbfe` |
| A2-2 | P2 | Booking dialog had no service/length choice — every booking took the provider's slot length (long procedures double-booked) | Fixed |
| A11a-2 | P2 | Self-service sign-up clinics moved to the platform's shared messaging identity at every boot | Fixed |
| A11a-3 | P2 | A revoked WhatsApp token / SMTP password never marked the channel `error` | Fixed |
| A11a-4 | P2 | WhatsApp STOP dropped (404) when the clinic's channel was disabled | Fixed (manual numbers); shared-number attribution → J |
| A8-2 | P2 | A procedure added to a reopened visit whose invoice was already issued is never billed or flagged | Proposal (needs a spec rule) |
| AUD-10 | P2 | Patient documents mirrored to the backup remote unencrypted, while the runbook promises the server cannot read backups | Proposal (owner decision) |

### C.4 Corrected or rejected claims

- *Tooth procedure re-linked after soft delete is lost* — rejected: `dental.repository.ts` upsert clears `deleted_at`.
- *A7-02 document authorization defect* — none found: keys built server-side, root-escape guard, `privacyWhere` on
  every read/download, archive limited to uploader/Owner/Admin, sanitised filenames.
- *A8-2* — partly: the code follows §12 rules 13/20 as written; the gap is a missing rule, not a code defect.

---

## D. OWASP Top 10 (2021) and API Security Top 10 (2023)

| Category | Checked | Result |
|---|---|---|
| A01 / API1, API5 Broken (object/function) access control | §20 matrix replay; cross-organisation tests; RLS check; URL case; Owner rail; hub scopes | AUD-01/02/03/18/19/20 fixed; isolation sound |
| A02 Cryptographic failures | bcrypt, hashed tokens, envelope encryption, rotation | A11a-5 fixed; AUD-10 open |
| A03 Injection | tagged-template SQL only (architecture rule), CSV formula guard | F1 fixed; none found |
| A04 / API4, API6 Insecure design, resource consumption, business flows | rate limits, locks, idempotency, unbounded inputs | AUD-11/12/16/17/22/23, A10-01, A7-01, A3-2 fixed; unbounded lists → J |
| A05 / API8 Misconfiguration | Caddy, CSP, CORS, env refusals, gitignore | AUD-06, AUD-08 fixed |
| A06 Vulnerable components | `npm audit --omit=dev` | see L (gate) |
| A07 / API2 Authentication | lock-out, timing, MFA, sessions, idle timeout | AUD-04/05/22, A1-2, A11a-1 fixed |
| A08 Integrity | refresh reuse detection, migrations, idempotent money writes | AUD-11/12 fixed |
| A09 / API10 Logging and monitoring, unsafe consumption of APIs | audit completeness, event catalogue, webhooks | AUD-01/02, A3-3, AUD-21, A11a-3 fixed |
| A10 SSRF | outbound guard | SMTP host not guarded, 6to4/NAT64 ranges → J |
| API3 Property-level authorization | validators/mass assignment | none found in reviewed modules |
| API7, API9 | inventory, SSRF | route fixtures and auth matrix tests cover every route |

---

## E. Role × resource notes (spec §20)

The §20 matrix is enforced in code (`config/permissions.ts`) and replayed by `tests/rbac/matrix.test.ts` (1,476
assertions, green). Changes in this pass: only an Owner may change another Owner's e-mail, password, status, deletion or
second factor (§6 rule 26); *Subscription* and *Support access* grants stay on the Owner role only (refused when given
or copied, ignored if found); on one patient's hub, Doctors and Assistants read **all** of that patient's visits and
appointments (§7 rule 8, v1.29); the patient's appointment list and appointment timeline items now need Appointments
Read (an Accountant no longer sees them). Own scope still applies to lists, the Today board, follow-ups and reports.

---

## F. User journeys

The code review of every journey is in the per-feature reviews (journey defects A1-1, A1-2, A2-1, A2-2, A6-02, A13-01,
A13-03, AUD-09 and AUD-20, all fixed). In addition, the user stories of `docs/user-stories-and-workflows.md` were
**walked live** (2026-10-20/21) in the local Windows Chrome against a stack built from this branch (rebased on master
with 033): the API from source as `clinic_app` / `clinic_bypass` (row-level security on), the built clinic app,
console and public site, a fictional demo clinic (`demo-clinic --size small`), a self-service trial clinic, a local
SMTP catcher for the e-mails, the sandbox payment gateway, English and Arabic, dark theme, 1366 px and a 390 px frame.
Each defect found was fixed on the spot with a test that fails before the fix, or recorded as a proposal.

**Walked**: front desk (register, duplicates, booking, walk-in check-in, intake, waitlist, cancel, follow-ups,
invoice + split payment + receipt, messages, Arabic), doctor (hub, start visit, findings with the ICD-10 catalogue in
Arabic, procedure, dental chart conditions, treatment plan, follow-up, complete, perio exam with keyboard entry and the
assessment, document upload with a disguised file), accountant (visits to invoice, refund, credit note, cash summary,
reports, hub scope), admin (users and the Owner rail, roles, branch hours and phone, templates, patient import with
undo, audit log, invitations, password reset), owner (subscription on the sandbox page, cancel / resume), console
(factor set-up, plans, subscription, refund + credit note, clinic page, announcements), public site (specialty list,
specialty request, sign-up → trial clinic). **Not walked** (time, and the browser extension disconnected): segments and
campaigns, support sessions, the remaining console pages (staff search, leads, health drill, admins and passkeys), the
tour and demo booking, the Owner's two-step set-up confirmation.

| ID | P | Found on the walk | Status |
|---|---|---|---|
| W-01 | P2 | An allergy (any list field) typed and not picked from the list was dropped on save — a medical alert lost | Fixed `f47fb24` (kit) |
| W-02 | P3 | Walk-in check-in has no path when the provider has no free slot today (emergency) | Proposal |
| W-03 | P2 | Branch *Edit hours* dialog: hour / minute / AM-PM boxes 53 px wide, values unreadable | Fixed `deaa78f` |
| W-04 | P3 | Waitlist accepts a preferred date in the past (entry expired at once); priority shows a bare `0` | Proposal |
| W-05 | P2 | *Check in* / *No-show* accepted days before the appointment; a mistaken no-show counts toward the 3-no-show flag | **Owner decision** (spec §8 has no date rule) |
| W-06 | P2 | Status changes were check-then-write: a double click counted one no-show twice; a cancel overwrote a check-in | Fixed `6e207a5` |
| W-07 | P3 | After an explicit sign-out, the next person at the computer landed on the previous user's page | Fixed `3a346ec` |
| W-08 | P3 | The visit's *Chief complaint* box had no accessible name | Fixed `f1a3ca4` |
| W-09 | **P1** | A dental clinic made by the production `bootstrap` CLI (and the demo) had no specialty → dental and perio charts read-only; the test suite's trigger hid it | Fixed `4c6bfe7`; existing bootstrap clinics need Dentistry once (console) |
| W-10 | P3 | Demo clinic services had no dental kind and one length | Fixed `78731ab` |
| W-11 | P3 | A complete patient shown *Incomplete* when booked from *Book follow-up* | Fixed `211526d` |
| W-12 | P3 | Server field errors put the raw field name in the sentence (Arabic too); a negative amount shows "Validation failed" | Proposal (systemic) |
| W-13 | P2 | No branch phone → every manual message blocked ("fill or remove {{branch_phone}}") with no way out for the sender | Proposal + owner item (W-18 removes the main cause) |
| W-14 | P3 | Admins were offered *Deactivate* / factor reset on an Owner's row (the API refused) | Fixed `c5e8eee` |
| W-15 | P2 | Roles screen: 8 raw translation keys in both languages; Owner-only rows offered to other roles | Fixed `3f8493c` + label guard test |
| W-16 | P3 | Branch / clinic phone accepted any text ("call us") — the text patient messages quote | Fixed `85bfba8` |
| W-17 | P3 | A malformed master key file / missing current key id passed start-up; operator factor set-up then answered 500 | Fixed `5b968fe` |
| W-18 | P2 | Sign-up's required mobile and city were dropped: trial clinics had no phone, the trial lead no number | Fixed `d40698d` |
| W-19 | P2 | Locally no e-mail is sent at all, so sign-up / invitation / reset could not be finished on a developer machine | Docs fixed `5ea6ed3` (mail catcher step) |
| W-20 | P2 | Perio assessment: missing inputs never shown, "not confirmed" printed as the suggestion, raw rule codes in *Why* | Fixed `72eec00` + label guard test |
| W-21 | P2 | Onboarding *Billing settings* never ticked when the Owner reviewed the defaults and saved them unchanged (only a save that changed a value was recorded; G22 counts a recorded save) | Fixed `85ae1fb` (owner's report) |
| W-22 | P3 | Dashboard *Today at a glance*: a tall column of twelve look-alike tiles beside two short cards (large empty space), no grouping, a quiet day = twelve tiny ٠ dots with nothing to do next | Fixed `7daeefc` (owner's request): full-width row, appointments beside money under headings, day-progress bar, quiet zeros, empty day → *Book an appointment*. Not checked at phone width in the browser (the window would not resize); covered by the 2-column grid below `sm` |

Confirmed live from earlier audit fixes: case-insensitive sign-in and reset e-mail (AUD-04), the Owner rail (AUD-18),
the Accountant's hub without appointments (AUD-20), hub opening audited (A3-3), Gregorian Arabic dates (A13-03), the
sandbox payment with an idempotent refund and credit note (AUD-11/16), no page overflow at 390 px on 12 clinic pages.
P4 notes of the walk (copy, ISO dates on the invoice page, raw bytes for plan storage, "1 branches", the sign-up's
password rule checked only after the bot check, the plan editor's unlabelled `dental.perio.3d`) are added to J.

---

## G. Performance

Measured in this pass: none of the D14 budgets was re-timed (the machine was shared with another session's test gate).
Reproduced: the year-9999 report loop (A10-01, unbounded CPU), the multipart sparse array (A7-01, hang), the bind-limit
failure (A3-2). Hypotheses with their checks:

| Hypothesis | Where | How to confirm |
|---|---|---|
| Pool exhaustion under bursts from queries on a second connection inside transactions | AUD-14 detector (`DB_NESTED_QUERY_LOG`) lists remaining call sites | Run the suite with `DB_NESTED_QUERY_LOG=…`; `perf-timing.ts` with 50 concurrent payments |
| Patient search cannot use its trigram index | `patient.repository` search | `EXPLAIN ANALYZE` on the pilot-plus dataset (`scripts/perf-data.ts`) |
| Missing indexes: `appointments(room_id,date)`, `payments.refund_of_payment_id`, invoices by `invoice_date` | §19 | `EXPLAIN` on room capacity / refund / receivables queries |
| Cache invalidation SCANs the whole Redis keyspace | `shared/cache.ts` | `SLOWLOG` with 100k keys |
| Invoice GETs run an organisation-wide overdue update | `invoice.service` | p95 of `GET /invoices/:id` under load |
| Unbounded: segment preview, receivables, income range, revenue movements, waitlist list | services | `perf-timing.ts` with pilot-plus volume |

Profiling procedure: `npx tsx scripts/perf-data.ts --volume pilot-plus` → `npx tsx scripts/perf-timing.ts --base-url …`
(p50/p95 against D14) → `node --cpu-prof` on the API for any endpoint over budget → `EXPLAIN (ANALYZE, BUFFERS)`.

---

## H. UX and accessibility

Fixed: AUD-09 (dialog closing on drag-select), A13-01 (stale combobox results), A13-03 (Gregorian Arabic dates), A1-2
(sign-out on restarts), A1-1 (staff deactivate/reactivate), A2-2 (service/length when booking), A6-02 (exports saved),
AUD-20 (hub shows the whole patient; other providers' records listed but not opened under own scope). Open (J): Toast
`role="button"` wrapping an action button and 4–10 s auto-dismiss without pause; static `<html lang="en">` before the
shell mounts; Advanced chart surfaces mouse-only; banners polling while the tab is hidden.

---

## I. Edge cases (spec §21) × tests — cases touched by this audit

| §21 case | Test |
|---|---|
| Appointment double booking / override | `appointments/move-race.test.ts` (move vs booking, two moves), `slots-booking.test.ts` |
| Optimistic locking (stale update) | `appointments/move-race.test.ts` (row changed between read and write) |
| Provider schedule / days off | `appointments/provider-days-off.test.ts` |
| Import: preview groups, apply, undo, retry | `patient-imports/{preview-large,apply-stop}.test.ts`, `undo.test.ts` |
| Marketing STOP replies | `communication/consent-race.test.ts`, `webhooks/signature-routing.test.ts` |
| Billing: duplicate payment, refunds, credit notes, renewal, grace, cancelled clinic | `subscriptions/races.test.ts` (14), `run.test.ts`, `checkout.test.ts` |
| Sessions: lock-out, rate limits, refresh | `auth/attempt-burst.test.ts`, `security/cross-site-limits.test.ts`, `auth/rate-limits.test.ts` |
| Owner accounts | `users/owner-rail.test.ts` |
| Reports: period bounds | `reports/period-bounds.test.ts` |
| Perio assessment inputs | `perio-depth/assessment-rules.test.ts` (fixture case `deep_pockets_without_margins`) |

---

## J. Roadmap (proposals, not done)

**Needs an owner decision**
- **AUD-10** documents in backups: per-file `age` encryption (keeps "the server cannot decrypt backups") vs a mandatory
  rclone `crypt` remote (symmetric key on the server). Recommended: per-file `age`.
- **A8-2** work added to a reopened visit after its invoice was issued: supplementary draft vs a visible *unbilled work*
  state in *Visits to invoice*. Recommended: the state first (no index change), then the supplementary draft.
- Three-decimal currencies (KWD, BHD, OMR, JOD) — money is two-decimal throughout.
- **W-05** check-in / no-show on an appointment of another day: recommended rule — check-in only on the appointment's
  day (branch day), no-show only once its start time has passed (spec §8 amendment + server check + hide the buttons).
- **W-13** manual messages without a branch phone: recommended — name the cause and link *Branch settings* in the send
  dialog, add *branch phone* to the onboarding checklist, ask for it in `bootstrap` (W-18 already fills it at sign-up).
- **W-02** emergency walk-in when the provider has no free slot: offer *next free slot*, the waitlist or an Owner/Admin
  override (spec §8 rule 3 mentions an Admin override that has no screen).

**P2/P3 next**
- AUD-14 rest: move every call site the detector reports onto `tx` (or hoist it), then switch the detector to throw
  under test.
- A11a-4 shared number: attribute a STOP to every clinic that messaged the sender from the platform number, not only
  those still on `platform_default`.
- Perio periodontitis case definition counts *non-adjacent* teeth (§10 P19) — code counts any two.
- Platform sign-in lock-out has the same check-then-increment shape as AUD-22 (operators, behind allowed addresses).
- Security: SMTP host SSRF guard; 6to4/NAT64 ranges in `http-guard.ts`; Graph ids only length-checked; `clinic_app`
  grants on platform tables without RLS; non-production fallback secrets; clinic JWT audience; `MFA_ENFORCE_PRIVILEGED`
  keyed on `NODE_ENV`; onboarding *hide* behind a read grant; segment CSV behind Segmentation Read; Meta SDK in the
  clinic CSP; Alloy's Docker socket; backup container receives the whole `.env`; staging MinIO defaults; unpinned CI
  actions and no `permissions:`; dev compose binds on all interfaces; change-password ignores the lock-out.
- Data/perf: double *No-show* count; concurrent plan amendments; audit "before" snapshot not awaited; month-end renewal
  drift; DST offset at UTC midnight (Egypt); trial notices only on an exact day; organisation-wide overdue update on
  invoice reads; Redis SCAN invalidation; day-list cache key ignores page size; missing indexes (G); trigram search;
  unbounded lists (G); float math and `Decimal(10,2)` overflow on procedure prices; billing/trial queues missing from
  the console queue list; room capacity checked under the provider lock only.
- Per-feature P3/P4 items recorded in the review notes: import (in-file national-id duplicates, failed import keeps rows,
  Arabic folding), visits (reopen moves a completed appointment back, `last_visit_date` backwards), chart (non-adjacent
  rule; the untranslated reasons are fixed by W-20), billing (insurer on-account remainder), reports (audit-log date
  filter excludes the chosen day), console (custom role names never shown), UX items in H.
- Live walk (F): **W-04** waitlist preferred date in the past and the bare priority `0`; **W-12** field errors with raw
  field names (systemic — translated field labels); P4 — the booking dialog's default source *Walk-in* for every
  booking and no *service* in the appointment dialog; after booking the calendar stays on today; ISO dates on the
  invoice page and the list view; split payment needs two dialogs; *Issue* has no confirmation; "Cancel" next to
  "Cancel appointment"; *Logout* vs *Sign out of all devices*; the plan editor's unlabelled `dental.perio.3d` and raw
  bytes for storage; "1 branches" on the pricing card and "daily encrypted backups" on the site (see AUD-10); the
  sign-up checks the password rule only after the ~8 s bot check; the app opens in the browser's last language rather
  than the sign-up's; "Teeth measured" counts charted teeth; name fields accept formula-like text (exports neutralise
  it); the custom-text box of a message takes the template's direction.

---

## K. Implementation summary

Commits on `bugfix/project-audit` (each with its tests; red proof run against the pre-fix code):

| Commit | Scope |
|---|---|
| `f689151` | Spec v1.29 |
| `1b6eafc` | Case-sensitive routing (AUD-01/02/03) |
| `e347221` | Owner rail, Owner-only grants, lower-case e-mail, even sign-in timing (AUD-18/19/04/05) |
| `47acd9c` `44ae754` `47690f5` `d1b7f0c` `b16a08a` | AUD-21, A10-01, A7-01, A9-1, A1-7 |
| `98bbb6d` `cca4b8b` `6e37f23` | AUD-06, AUD-07, A2-1 |
| `a28971b` `beb0c45` `0333343` `069a841` `ed4dbfe` `48f3c35` `f96dc27` | Client and kit: AUD-09, A13-01, A1-2, A1-1, A6-02, `?payment`, A13-03 |
| `4f1874c` | Subscription billing races (AUD-11/12/16/17, A12-01/02) + migration `20261020130000_platform_invoice_period_key` |
| `faf86f1` `c36a84f` `7473aec` | AUD-22, A1-3, AUD-23 |
| `ad4c6f8` `3fa0504` `30b1389` | AUD-13, AUD-14, AUD-15 + A3-1/A3-2 |
| `cabe38e` | AUD-20 + A3-3 (hub continuity, hub read audited) |
| `26d3843` `bfa5139` `5abf0d4` | A11a-1, A11a-5, A11a-2/3/4 |
| `259c94d` `73f3498` `384daeb` `f70bc75` | A5-01, P3 set (+ 2026-10 F1), A2-2, AUD-08 |
| `f47fb24` `deaa78f` `6e207a5` `3a346ec` `f1a3ca4` `4c6bfe7` `78731ab` `211526d` `c5e8eee` `3f8493c` `85bfba8` `5b968fe` `d40698d` `72eec00` `85ae1fb` `7daeefc` | Live-walk fixes W-01 … W-22 (section F) |
| `b661cce` (merge of `9dd71c1` `b91a6f1` `b4a3687`) | Codex follow-ups on J items: kit toast has its own close button and pauses on hover/focus; `<html lang/dir>` set before first paint; outbound guard reads 6to4 by its embedded IPv4 and refuses Teredo and local NAT64 |
| `0264a62` `ef6f811` `cd98580` `9e6f96d` | Test harness: rate-limit users created one at a time; Owner-copy role test; the table reset waits for, and retries after, late platform audit writes |

Docs: `docs/rules.md` §8 item 6 (money moves once), `docs/operations/{billing,backup-restore,logging}.md`,
`specs/032-subscription-billing/contracts/gateway.md`, App. B variables (`RATE_LIMIT_WEBHOOK`,
`RATE_LIMIT_WEBHOOK_REFUSED`), `.env.example`, `deploy/env.production.example`, e2e and CI environments.

Behaviour changes users will notice: Admins can no longer change Owners; Owner-only grants cannot be given to other
roles; doctors/assistants see the whole patient on the hub (other providers' records listed, not opened); Accountants
lose appointment items on the hub; opening a patient's hub is audited; a sign-in must be JSON; Owners/operators may see
409 *A payment for this clinic is being processed* during a running charge; renewals move the period after the charge
settles; an operator-cancelled clinic cannot pay or check out; a refused refresh no longer signs everyone out on a
restart; console dates are day-first; perio assessment may suggest nothing (naming the missing input) instead of
*Health*.

---

## L. Release readiness and limitations

**Gate** (local; `master` with 033 + this branch; the audit's own test database `clinic_system_audit_test`, Redis DB 4,
one test process at a time):

| Step | Result |
|---|---|
| Server lint, typecheck, migration safety, `prisma migrate diff` | clean (one existing lint warning, `lead.validator.ts` unused import) |
| Server tests, 87 folders / platform files (2026-10-20/21) | all green — 82 on the first pass; `auth`, `encounters`, `feature-flags`, `modules`, `platform/auth.test.ts` re-run green (load timeouts, a rate-limit test that raced its own users, a TRUNCATE deadlock with a late platform audit write — the last two fixed in the harness) |
| Server re-runs after the live-walk fixes and the Codex merge (2026-10-21) | green: appointments 64, auth 55, encounters 81, feature-flags 26, shared 126, signup 19, leads 49, onboarding 7, channels 47, modules 115, communication 339, clinical-catalog 52, webhooks 17, architecture 425, platform/auth 22; billing, cli, workspace, reports file by file; cycle 44, organizations 8, trials 29, entitlements 26, announcements 15, audit 51, tenant-status 241, platform provision 14 / support 8 / perf 2 |
| Client (4 shards) | 269 files, 2 686 passed, 1 skipped; lint (existing warnings only), typecheck, `build:check` 257.2 KB of 267 KB |
| Console (`admin/`) | 29 files, 241 passed; lint, typecheck, `build:check` 192.4 KB of 200 KB |
| Kit (`packages/ui`) | 30 files, 210 passed; typecheck |
| Public site (`landing/`) | 12 files passed, lint, typecheck (no change after the first pass) |
| `npm audit --omit=dev` | root 0; server 22 moderate, 0 high or critical |

**On this machine** a whole server folder in one Jest process grows until garbage collection stalls (hook time-outs) or
the heap runs out (`billing`, `cli`); every such folder passed when re-run file by file. CI runs folders in shards on
fresh runners and is not affected, but a developer machine with little free memory should run large folders file by
file (`AGENTS.md` and the coworker guide say so).

**Live walk**: section F (22 findings; 17 fixed, 4 proposals, 1 owner decision).

**Not run or not verified here**:

- the Playwright end-to-end suite (`e2e/`) — its environment is fixed (AUD-08) but the stack needs more Docker memory
  than this machine had free; run it in CI or on a larger machine before the pilot;
- the CI backup-restore drill (`workflow_dispatch`); `pg_dump` as the bypass role was verified locally (AUD-07);
- the phone-width check of the new *Today at a glance* in a browser (W-22) — covered by the responsive classes only;
- walk of segments and campaigns, support sessions, the remaining console pages, the tour and demo booking (walked
  on 2026-10-22 — section M);
- a real payment gateway and ZATCA onboarding (032 placeholders D7) — the billing race fixes are proven on the sandbox
  gateway only; the real driver must honour the idempotency keys (`specs/032-subscription-billing/contracts/gateway.md`);
- load and timing budgets (section G hypotheses were not measured on production-sized data).

**Release readiness**: this pass removes the defects listed in section C and F, but it does **not** make the system
production-ready or secure by itself. Before a pilot: the owner decisions in `docs/todo-later.md` (*Project audit
2026-10-19*: AUD-10 documents in backups, A8-2, W-05, currencies), the e2e suite and the backup drill on CI, the 032
gateway and ZATCA placeholders, and the go-live checklist in `docs/operations/go-live-checklist.md`.

---

## M. Feature 034 review and second live walk (2026-10-22)

Feature 034 (tenant data lifecycle and domains, MVP v1.30 §25 part 4, §6 rule 27) merged after this audit (`8709cd8`).
It was reviewed the same way — five read-only reviewers (export; deletion and the `deleted` status; data requests, the
daily run, console routes and audit; addresses, hosts, domains, TLS and the hand-over; clinic and console screens), every
claim re-read by the main agent, the decisive ones reproduced (the deletion order printed from `deletionOrder()`, the CSV
join red-checked against the old line, money cells and the single-use link checked in a real archive) — then walked live
on a fresh walk database (row-level security on, the API as `clinic_app`, development quick sign-in so no password was
typed). Branch `bugfix/review-034-walk`; every fix has a test that fails on the old code.

### M.1 Fixed (review)

| ID | P | Finding | Fix (commit) |
|---|---|---|---|
| R-01 | P1 | **Deleting any real clinic failed** — the order honoured required links only, so the `links` step emptied both sources of every tooth procedure and an intake's appointment, which CHECK constraints forbid; the run failed after removing every stored file, again every day | the order honours optional links unless a cycle forces otherwise (21 → 10 emptied links); an architecture test reads every one-of CHECK from the migrations (`2c95755`) |
| R-02 | P1 | **An active clinic could be deleted** — a run resumed on a clinic reactivated while its deletion was `running`; a cancel that read `confirmed` just before the run answered 200 and the clinic was deleted anyway; the run itself was not audited (FR-033) | the run removes nothing unless the clinic is cancelled and takes the deletion by compare-and-set; cancel / confirm / withdraw compare-and-set; reactivation and the Owner's writes (export, payment, data requests) refused while it runs (409); started / completed audit entries for the Owner and operator (`b31d46b`) |
| R-03 | P2 | Export CSVs broke at every 1,000-row page (rows glued; an empty last page appended BOM bytes and the header) | a line break before later pages, nothing for an empty page (`ee3391f`) |
| R-04…R-09 | P3 | Money as `"""15"""`; an export lost by the queue blocked all later ones; a failed notice failed a ready export; platform exports counted against the Owners' three a day; legacy free-text logo/avatar values failed the export (and could name another clinic's file, removed by a deletion); a write error could hang the worker or crash the API | (`ee3391f`) |
| R-10 | P2 | Sign-up and console provisioning skipped the reserved names and the former-name history (L12) | one rule, also `xx--` labels (`1ba1f92`) |
| R-11…R-16 | P3–P4 | With the main address one label under the base, a clinic named like it took it over; clinic origins allowed with any scheme or port; domains verified without the module; a same-day re-run counted a domain failure twice; the daily check's changes reached no audit log (an entry needs a person — `audit_logs_actor_check`); production accepted subdomains without a TLS ask token | (`1ba1f92`) |
| R-17…R-25 | P3–P4 | No run lock (the CLI and the 01:40 run could execute a deletion twice); reminders only on the exact day (lost after a missed run or a late entry); a failed bell write kept the once-only claim; one clinic's failure stopped the step; data requests dated by the UTC day (Riyadh 00:00–03:00 refused "today"); overdue + status filter; no `changes` in data-request audit entries; reasons over 300 characters → 500; anonymisation left licence, specialty and factor dates; `lifecycle-tick` never exited | (`b53b82c`) |
| R-26…R-31 | P2–P4 | Address change and domain removal one click (Enter was enough) — permanent in effect; the not-in-plan card empty (the notice renders for record modules only) and the module name a raw key; *Mark as completed* one click; any 404 hid the sign-in form; the deletion card stale after a download; polling in hidden tabs wiped action errors; a calendar day parsed as UTC; the Arabic comma in English | (`ab6ef72`) |
| R-32 | P3 | The console's *Export for the Owners* reason was asked for and thrown away | required and kept in the platform audit (`86a25b4`) |

### M.2 Fixed (walk)

| ID | P | Finding | Fix |
|---|---|---|---|
| W2-01 | P2 | **System roles near-empty** for a clinic created before the API's first start (bootstrap / demo-clinic on a fresh database): roles take only the grants whose permission rows exist, the catalogue is written at boot, and nothing tops roles up — the receptionist had 3 of 20 grants and saw no page (found as an empty read-only support session) | the catalogue is written before system roles are created (`270a3db`); existing clinics untouched — `docs/todo-later.md` has the check |
| W2-02 | P4 | Data requests showed a patient's English name on the Arabic page | `patient_name_ar` (`92273b5`) |
| W2-03 | P4 | "1 leads", "1 jobs retried", "1 requesters notified"; a stale funnel note | plural forms, Arabic six forms (`514bdba`) |
| W2-04 | P4 | The development quick sign-in listed no user and signed nobody in since 028 (row-level security) | bypass client in the dev repository, allow-listed (`fef347b`) |

### M.3 Walked live (2026-10-22, local Windows browser; clinic app, console, public site)

US-ADM-12 (an erasure request — retention note, due date, confirmation before completing), US-OWN-14 (export; the archive
read in memory: 138 entries, a manifest, no password or factor columns; the link single-use), US-OWN-16 (address name
change with confirmation, former name listed, next change after 24 hours), US-OWN-17 (domain added with its records;
removal asks first), US-OPS-22 (export for the Owners with a reason, kept in the platform audit; the Owners told),
US-OPS-24 (domain disabled with a code), US-OPS-25 (restore drill recorded; the 90-day warning before it), US-OPS-07
(staff search, reset link — an Arabic e-mail, the link on the main address), US-OPS-08 / US-OWN-09 (a read-only session
starts at once; a full session waits, the Owner approves, the doctor's view with the banner, ended from the banner),
US-OPS-14 (logging drill — its reference found in the log), US-OPS-12 (demo request → lead → contacted; demand; funnel
with visitor steps), US-ADM-07 / US-SYS-03 (segment from a preset, campaign to 8 patients, all sent in the marketing
window), US-VIS-03 (demo booking), US-VIS-07 (body → head → mouth → Dentistry workspace → 7-step tour → closing call;
events recorded), US-OPS-23 / US-OWN-15 / US-SYS-13 (cancel → scheduling refused before the retention end → scheduled →
nothing runs unconfirmed → the Owner confirms → the run completes on a clinic holding a visit's tooth procedure and an
appointment-only intake: tombstone, 819 records counted, 7 staff anonymised, 61 audit entries kept, the run audited, the
Owner can no longer sign in — through the same API calls the screens make, the browser having disconnected).

**Not walked**: US-OWN-06 (two-step sign-in — needs a typed password and an authenticator, which this session does not
handle), US-OPS-16 (administrators, My account, passkeys — the local browser disconnected; passkeys need a real
authenticator), clinic addresses on real subdomains and the cross-address hand-over (`TENANT_SUBDOMAINS` off in the
walk), custom-domain verification against real DNS, the Arabic pass of the public site, phone width.

### M.4 Proposals (not fixed — owner decision or larger change; `docs/todo-later.md`)

- **P3** The hand-over can be forced on a victim (an attacker's fresh code redeemed silently on another address): ask
  before redeeming, never replace a different session silently.
- **P3** Domain squatting: a pending host is unique forever (another clinic can claim `realclinic.com` without proof) —
  uniqueness for active hosts only, ownership to whoever verifies first, pending hosts expire, a per-clinic cap (a
  migration).
- **P3** Certificate issuance: every `<slug>.<base>` gets its own on-demand certificate (Let's Encrypt allows 50 a week
  per registered domain; Caddy 2.8+ has no `interval`/`burst`) — a wildcard certificate for the base by DNS-01, on-demand
  only for custom domains.
- **P3** An active custom domain is never checked to point at the service, and token links (reset, invitation,
  hand-over) go to it — check the CNAME/A target; build token links on the subdomain or the main address.
- **P3** A clinic whose plan dropped custom domains keeps its active hosts serving (needs a disable reason).
- **P3** A hand-over minted when a second factor is confirmed expires (60 s) while the user saves the recovery codes.
- **P3** Extending a request already overdue clears the overdue flag (a legal question).
- **P3** Export paging by OFFSET (rows can be missed or doubled while the clinic works; slow on large tables) — keyset
  paging; an S3 single PUT caps archives at 5 GB — multipart; deletions run one statement per table, not in batches.
- **P3** System actions have no actor in the clinic audit log (`audit_logs_actor_check`): they are attributed to the
  Owner who added a domain, or to the confirming Owner and the scheduling operator — a real *system* actor needs a §17
  decision.
- **P4** Reset / invitation / sign-up sign-ins on a foreign address are not handed over; `/api/public/tenant-host` has
  no rate limit; HSTS `includeSubDomains` is sent on customers' apex domains; console writes still reach a deleted clinic
  and `lifecycle-tick --at` accepts a future time in production; cached reports are not swept after a deletion; a
  request's notes cannot be edited; "0 days left" instead of "Due today"; raw step keys on the console's deletion card;
  `organization_deleted` shown as "session expired"; restore-drill dates by the UTC day; a download counted before it
  finishes; an export already preparing when a deletion starts can outlive it.
- **P4 (walk)** A support session's view is lost on reload (its token lives in memory); Arabic e-mails greet staff by
  their English name; the lead page shows raw role / country / language values; the public site's "1 workflows".
