# SECURITY_AND_COMPLIANCE — Threat model, controls, regulatory landscape

> **As of**: 2026-10-08 · **Status**: Shipped controls are marked; everything else is **Proposed**. Every legal or
> regulatory statement is **Uncertain** until confirmed by Saudi counsel — this document is an engineering checklist,
> not legal advice. **Never claim compliance** with any law or standard on the site, in sales or in contracts until it
> has been verified (LANDING §14).

---

## 1. Principles

1. **Tenant isolation is the first security requirement.** One cross-tenant leak of health data is an existential event.
2. **Server-side or it doesn't exist.** UI hiding is convenience; the API decides.
3. **Least privilege everywhere** — clinic roles with scopes, platform roles, service credentials, database users.
4. **Everything sensitive is audited**, immutably, with who / what / when / why.
5. **Minimise data** — the platform sees metadata, analytics see no personal data, logs carry no clinical content.
6. **Assume breach** — encrypted backups, short-lived tokens, revocable sessions, rotation, tested restores.
7. **Secure by default, fast by design** — security controls must not add clicks to daily clinical work.

## 2. Assets and data classification

| Class | Examples | Where | Handling |
|---|---|---|---|
| **C4 — Health data** | Diagnoses, charts, perio exams, documents/X-rays, visit notes, medications, allergies | Postgres, object storage | Tenant-isolated; audited reads for sensitive views; never in logs/analytics; encrypted at rest and in transit; export controlled |
| **C3 — Personal data** | Patient identity (names, national ID/Iqama, phone, DOB), staff accounts, lead contacts | Postgres | Tenant-isolated; minimal in platform views; erasable where law allows |
| **C3 — Financial** | Invoices, payments, insurer receivables, subscription payments | Postgres, gateway | Tokenised cards only (never stored); audited |
| **C3 — Secrets** | JWT secrets, tenant channel credentials, gateway keys, encryption keys | Secret manager, env | Never in git, logs or API responses; rotation plan |
| **C2 — Operational** | Audit logs, usage, metrics | Postgres, monitoring | Immutable audit; retention policy |
| **C1 — Public** | Marketing content, specialty registry, plans | CDN | Integrity only |

## 3. Threat model

### 3.1 Actors

| Actor | Motivation / risk |
|---|---|
| Curious or malicious **clinic user** | Reads another tenant's data (IDOR), escalates role, exports data |
| **Ex-employee** | Uses a live session or shared password after leaving |
| **Anonymous attacker** | Credential stuffing, sign-up abuse, spam via demand forms, scraping, injection |
| **Compromised platform admin** | Mass data access, tenant sabotage |
| **Malicious tenant (trial)** | Uses platform messaging identity for spam/phishing, abuses storage, probes isolation |
| **Provider / supply chain** | Compromised npm package, webhook spoofing, provider breach |
| **Insider with infrastructure access** | Direct database or bucket access |

### 3.2 Key threats and controls

| # | Threat | Today | Control | Ref |
|---|---|---|---|---|
| T1 | IDOR via client-supplied `branch_id` / ids | **Fixed (027), and row-level security forced since 028** (F1, F2; isolation suite `server/tests/isolation/`) | Ownership check on every override; required org params; isolation suite | R1 |
| T2 | Cross-tenant cache read | **Fixed 2026-10-11 (026)** (F13) | Org-prefixed keys; two-tenant cache tests | R12 |
| T3 | Number collisions reveal or block tenants | **Fixed** — per-organisation counters (`shared/sequence.ts` `nextSequence(organization_id, name)`) (F4, F5) | Per-org numbering | R2 |
| T4 | Tenant self-elevates plan / un-suspends | **Fixed** — the organisation's self-service allow-list has no plan or status field (`ORGANIZATION_UPDATABLE_FIELDS`); status and plan are set from the console (F6) | Remove fields from allow-list; platform-owned status | R3 |
| T5 | Spam/phishing through shared WhatsApp/SMS identity | **Mitigated (027–028)** — per-clinic channel credentials; the shared `platform_default` sender is for pilots only (F8) | Per-tenant credentials; trial limits; content templates only for automation | R5 |
| T6 | Credential stuffing on `/auth/*` | Per-account lockout + **IP rate limits (Shipped 026)** + **TOTP second factor for Owners and Admins, enforced in production (Shipped 028)**; partial — only a short weak-password list (`shared/weak-passwords.ts`), no breached-password service | IP rate limits, breached-password check (optional), MFA for Owners/Admins | R8 |
| T7 | Bot abuse of public forms / sign-up | **Shipped 031** — proof-of-work challenge, address and contact limits, e-mailed sign-up link; no CAPTCHA and no disposable-domain list | CAPTCHA, IP + contact rate limits, e-mail/phone verification, disposable-domain list | R14 |
| T8 | SSRF via tenant-configurable gateway URLs | **Shipped 027** — a clinic-typed address goes only through the SSRF-safe client (https, public addresses, no redirects: `shared/channels/post-json.ts`) | Provider allowlist or public-IP-only resolution; no redirects; timeouts | R15 |
| T9 | XSS → token theft | React escaping (Shipped); CSP + refresh token in `HttpOnly`/`Secure`/`SameSite=Strict` cookie, access token in memory only (Shipped 026 — D25) | CSP, no `dangerouslySetInnerHTML` without sanitising, refresh token in `HttpOnly` cookie (D25) | R8 |
| T10 | Platform admin compromise | **Shipped 027–028** (see section 4) | Separate realm, TOTP, IP allowlist, step-up, no patient data by default, dual control for MFA resets | 027 |
| T11 | Impersonation abuse | **Shipped 028** — support sessions (see section 4) | Reason, time box, read-only default, Owner approval for full, dual audit, banner | 027 P5 |
| T12 | Webhook spoofing (WhatsApp, payments) | Signed WhatsApp webhook (Shipped) | Per-tenant secrets; signature + timestamp; idempotency | R5, 029 |
| T13 | Malicious file upload | Content sniffing, size limit, allowed types (Shipped); S3-compatible object storage alongside local, private bucket (Shipped 026) | Object storage, no inline HTML/SVG serving, `Content-Disposition`, AV scan (optional) | R6, R16 |
| T14 | Public file URLs leak | **Fixed 2026-10-11 (026)** — no pre-signed or long-lived URLs at all: every download streams through the authorised API endpoint (permission + organisation + private flag checked), private bucket, no file URL ever appears in a response | Authorised download; pre-signed URLs ≤ 5 min; private bucket | R16 |
| T15 | Data loss / ransomware | **Fixed 2026-10-11 (026)**: scheduled encrypted (age) off-site dumps with heartbeat monitoring, a documented restore drill (target RTO ≤ 4 h; **RPO is 1 hour with the bundled stack's hourly backups, ≤ 15 min only with managed point-in-time recovery** - `docs/operations/deployment.md` §4). Only a local rehearsal is logged; the real quarterly drill (K1) is not yet done - `docs/operations/backup-restore.md` | Managed Postgres PITR, encrypted off-site dumps, bucket versioning, quarterly restore drill | 026 |
| T16 | Supply-chain compromise | Lockfiles; **CI `npm audit` (high/critical fails the build), pinned Node 24, image build (Shipped 026)** | CI `npm audit`/advisory checks, pinned Node, minimal runtime deps, image scanning | 026 |
| T17 | PHI in logs or analytics | **Shipped 026, 029** — log redaction of sensitive keys and value patterns (`shared/redact.ts`, section 4) | Log redaction policy; analytics without PII | §5.10 |
| T18 | Mass export by a legitimate user | Exports audited (Shipped) | Export permissions (Shipped), rate limits, alert on unusual volume | 025/027 |

### 3.3 Platform realm specifics
Separate table, secret, audience and origin; TOTP mandatory with recovery codes; IP allowlist or zero-trust gateway;
10-min access / 8-h refresh; step-up for suspend, cancel, delete, export, full impersonation, plan price changes;
platform audit of every request including reads; console never displays patient records; MFA reset and new platform
owner require a second platform owner (dual control).

## 4. Shipped controls (baseline)

- bcrypt password hashing; password rules (spec §6 rule 7).
- 15-min JWT + 7-day rotating opaque refresh tokens in Redis with reuse rejection; sign out of all devices.
- Lockout after 5 failures for 15 min; single-use 60-min reset links.
- RBAC re-resolved per request; the pairs of spec §20 (`PERMISSION_MATRIX` in `server/src/config/permissions.ts`); scopes; owner safety rails; matrix replayed by tests.
- Immutable `audit_logs` (DB trigger refuses update/delete) for writes, sign-in/out, sensitive reads, exports, prints.
- Validators on every write; Prisma (parameterised) only in repositories.
- Foreign ids answer 404; many cross-tenant tests.
- Uploads: content-type sniffing, size limit, allowed types, private documents.
- Signed WhatsApp webhook; consent checked at send time; send window; dedup.
- Errors without stack traces in production.

**Shipped 026–038** (the tables in §3 and §5 predate some of these, and the "Today" column of §3.2 was re-baselined against this list on 2026-11-06; the code and `docs/operations/` runbooks govern):

- Row-level security **forced** on every table carrying clinic data (`clinic_app` role, `app.organization_id` per
  query; audited `clinic_bypass` client allow-listed by an architecture test); `node dist/cli/rls-check.js` verifies (028).
- Cookie-only refresh session (`HttpOnly`/`Secure`/`SameSite=Strict`, `/api/v1/auth`), access token in memory,
  rotation with reuse detection, origin + `X-Requested-With` check on refresh/logout (026).
- No second factor for clinic sign-in: the owner removed it on every profile (2026-12-24, #694). The TOTP and
  recovery-code implementation is kept so a reversal is a capability flag, and the accepted risk is recorded in #695.
- Operator realm: own secret/audience/cookie, mandatory TOTP, passkeys (optionally required), step-up for risky actions,
  allowed-address list (`PLATFORM_ALLOWED_IPS`, required in production) (027–028).
- Support sessions read-only by default; full access only after the clinic Owner approves; banner; both audit logs (028).
- Sealed secrets (envelope encryption with AAD, `shared/secret-box.ts`) for channel credentials and TOTP secrets;
  `rewrap-secrets` for key rotation (027).
- Log redaction of sensitive keys and value patterns (e-mail, phone, national ID, card numbers via Luhn, JWTs, URL
  tokens) (026, 029).
- Proof-of-work challenge (HMAC-signed, single use) plus address and contact limits on public writes — sign-up,
  specialty and demo requests (031).
- Per-clinic WhatsApp channels: each clinic's number posts to its own endpoint token, HMAC-SHA256 checked against that
  clinic's app secret (027).
- The platform-level `identities` table (e-mails, passwords, second factors) is revoked from `clinic_app`; only the
  allow-listed bypass repository reads it (035).

## 5. Required controls by domain

### 5.1 Authentication and sessions
| Control | Phase |
|---|---|
| IP-based rate limits on login, refresh, forgot/reset, sign-up, verify | **Shipped 026** (R8) |
| MFA (TOTP) optional for all staff, **required for Owner and Admin** on paid plans | 027 P2 |
| Refresh token transport: `HttpOnly; Secure; SameSite=Strict` cookie scoped to the API host (`/api/v1/auth`), access token in memory; CSRF protection on the refresh endpoint (origin + `X-Requested-With` check) — **D25** | **Shipped 026** |
| Session list per user (device, IP, last seen) with revoke | 027 |
| Deactivation revokes all sessions immediately (verify) | **Shipped 026** test |
| Password reset and invitation tokens single-use, hashed at rest in Redis | **Shipped 026** |

### 5.2 Authorisation and tenant isolation — the checklist
Every tenant-scoped endpoint must satisfy all of these; the isolation suite tests each:

1. Tenant context comes only from the token.
2. Every id in params, query or body that points to a tenant-owned row is resolved **with** the organisation
   (`findOwn`-style) — or checked with an ownership helper — before use.
3. Every `branch_id`, `room_id`, `provider_id`, `insurer_id`, `service_id` override is verified to belong to the
   organisation.
4. Repository functions for tenant data take `organization_id` as a **required** argument (architecture test).
5. Lists and searches filter by organisation even when a branch is given.
6. Writes that touch other rows (status sweeps, expiries) are scoped the same way (F2 lesson).
7. Cache keys include the organisation.
8. Jobs iterate organisations explicitly and pass the organisation down.
9. File keys are organisation-prefixed and downloads check organisation + permission + private flag.
10. Foreign ids answer **404**; no error message reveals existence.
11. Exports, prints and imports are permission-checked, scoped and audited.
12. Entitlements are intersected with role grants server-side.

### 5.3 Input, output and web security
CORS allowlist (`app.`, `admin.`, tenant domains later) · security headers (HSTS, CSP with no `unsafe-inline` for
scripts, `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors 'none'` except where embedding is required) ·
request body size limits · JSON-only APIs · strict validators · output encoding by React · sanitise any rich text ·
generated PDFs built from data, not HTML strings.

### 5.4 Files
Private object storage; server-side encryption; authorised download endpoint; pre-signed URLs ≤ 5 min; images
re-encoded; DICOM/TIFF download-only; `Content-Disposition: attachment` for non-previewable types; optional malware
scanning before availability; lifecycle rules tied to tenant deletion.

### 5.5 Secrets and cryptography
Secrets from a managed secret store (never `.env` in production images) · separate secrets per environment and per
realm · envelope encryption for tenant credentials (data key per record, master key in KMS/secret manager, `key_id`
stored for rotation) · TLS 1.2+ everywhere, including to Postgres and Redis · database encryption at rest (managed
provider) · annual key rotation plan.

### 5.6 Messaging and webhooks
Per-tenant credentials (R5) · webhook signature + timestamp tolerance + idempotency key · tenant resolved from the
endpoint/phone number id before payload matching · trial tenants send only approved templates through the platform
identity with low daily caps · opt-out honoured at send time (Shipped).

### 5.7 SSRF
Any outbound URL configurable by a tenant: scheme `https` only, DNS resolved and checked against private/link-local/
metadata ranges at connect time, no redirects, short timeouts, response size cap, egress allowlist where the platform
permits.

### 5.8 Abuse and rate limiting
Per-IP and per-account limits on auth; per-IP, per-contact and global limits on public forms; CAPTCHA on public writes;
per-user and per-patient manual-message limits (Shipped); per-tenant message caps by plan; export volume alerts.

### 5.9 Audit
Tenant `audit_logs` gains `impersonator_id` (R7); platform `platform_audit_logs` immutable; audit retention ≥ the
medical-record retention decided in D10; audit exports are themselves audited; time synchronised (UTC storage).

### 5.10 Logging, monitoring and alerting
Structured JSON logs with request id, organisation id, user id — **no** request bodies, clinical text, national IDs,
phone numbers or tokens (redaction middleware) · error tracking with PII scrubbing · deep health/readiness · uptime
checks · alerts: 5xx rate, queue failure rate, webhook signature failures, login failure spikes, unusual export volume,
cross-tenant 404 spikes on a single account (probing signal).

### 5.11 Backups and disaster recovery
| Item | Target |
|---|---|
| Postgres | Managed PITR (≥ 7 days) + daily encrypted logical dump to separate storage/account, 35-day retention |
| Object storage | Versioning + cross-account/region replica (residency permitting, D3) |
| Redis | Not a source of truth except sessions/queues; persistence on; loss = re-login and re-enqueue (boot re-enqueues stale messages — Shipped) |
| RPO / RTO | RTO ≤ 4 h. RPO ≤ 1 h with the bundled stack (hourly backups, decision D10), ≤ 15 min only on managed Postgres with point-in-time recovery; revisit for paid tiers |
| Drill | Quarterly full restore into an isolated environment, documented |
| Per-tenant restore | Through tenant export/import tooling (shared schema makes point restore of one tenant impractical) |

### 5.12 Supply chain and CI
Pinned Node (`engines`, `.nvmrc`), lockfiles, CI dependency audit failing on high/critical, container image scanning,
minimal runtime image (`npm ci --omit=dev` verified), signed commits/protected `master`, secrets scanning in CI.

### 5.13 Incident response
Runbook: detect → contain (revoke sessions, rotate secrets, suspend tenant/features) → assess scope via audit logs →
notify (tenants as controllers; regulator where the operator has obligations — PDPL timelines, reportedly 72 hours to
SDAIA: **Uncertain, verify**) → recover → post-mortem. Named on-call owner from the pilot onward.

## 6. Regulatory landscape (all **Uncertain** — legal review required)

| Area | What to check | Product impact |
|---|---|---|
| **Saudi PDPL** (Personal Data Protection Law, regulator SDAIA) and its implementing regulations | Health data as sensitive data; lawful bases; controller vs processor duties; cross-border transfer rules; breach notification; data subject rights; records of processing; DPO requirement | DPA, privacy notice, transfer decisions (D3), export/erasure tooling (G12), breach runbook |
| **Health-sector rules** (Ministry of Health, national health-information standards) | Medical-record retention periods; hosting/residency expectations for health data; licensing of health IT | Retention policy (D10), hosting region (D3) |
| **NCA controls** (e.g. Essential Cybersecurity Controls, Cloud Cybersecurity Controls) | Whether they apply to a private SaaS serving private clinics, or only when serving government/critical entities | Control framework mapping for Enterprise/government sales |
| **CST cloud regulatory framework** | Data classification and cloud-provider registration obligations | Provider choice, contracts |
| **ZATCA e-invoicing (Fatoora)** | Phase 2 integration for the operator's own invoices; whether/when clinics' patient invoices must integrate | 029 scope (D15); never claim for patient invoices until built |
| **VAT on private healthcare for citizens** | Current treatment of the "citizen exemption" implemented in 022 | Wording on the site; tax adviser |
| **NPHIES** | Insurance eligibility/claims integration requirements | Not planned; never claimed |
| **Other GCC / Egypt** (D24) | UAE PDPL and health-data laws, Egypt Law 151/2020 and its regulations, local e-invoicing | Per-market launch checklist |
| **Messaging rules** | WhatsApp Business policy (templates, opt-in), local SMS sender registration | Per-tenant channels, consent records |

## 7. Roles, contracts and data subject rights

- **Clinic = controller** of patient data; **operator = processor** (DPA defines instructions, sub-processors,
  security measures, breach notice, deletion/return at end of contract, audits).
- **Operator = controller** of its own customer data (clinic accounts, leads, billing).
- Sub-processors list published (hosting, storage, e-mail, SMS, WhatsApp BSP, payment gateway, error tracking,
  analytics) with change notification.
- Patient requests (access, correction, erasure) are handled **by the clinic** in the product (export per patient is
  Shipped; correction via edit; erasure constrained by medical-record retention — D10); the operator assists.
- Lead requests (access, erasure) handled by the operator in the console (console *Leads* → *Erase*, MVP §26).

## 8. Security testing programme

| Test | When |
|---|---|
| Two-tenant **isolation suite**: for each tenant route, call with tenant B's token and tenant A's ids/overrides → expect 404 / no rows / no writes | 027 P0, then every feature |
| RBAC matrix replay (Shipped) + platform matrix replay | Every CI run |
| Realm separation tests (tenant token on platform routes and vice versa) | 027 P1 |
| Lifecycle tests (suspended = read-only, cancelled = export-only) | 027 P2 |
| Architecture tests: no optional `organization_id` in repositories; no direct Prisma outside repositories (Shipped); no `cors()` without allowlist | 027 P0 |
| SSRF tests for configurable URLs | 027 (R15) |
| Rate-limit and CAPTCHA tests on public routes | 028 |
| External penetration test (app + API + console) | Before the first paying tenant |
| Restore drill | Quarterly from pilot |

## 9. Release security checklist (per feature)

- [ ] Tenant isolation checklist §5.2 satisfied; isolation tests added for every new route.
- [ ] Permission pairs added to the matrix and tests; entitlement/module key declared.
- [ ] Audit entries for writes, sensitive reads, exports, prints.
- [ ] Validators on every input; no client-trusted ids.
- [ ] No PII/PHI in logs, analytics, error messages or URLs.
- [ ] Secrets only from configuration; none returned by APIs.
- [ ] Rate limits for any public or expensive endpoint.
- [ ] Migration reviewed for data exposure (new columns default-safe; backfills scoped by organisation).
- [ ] Bilingual error messages that reveal nothing about other tenants.
- [ ] Docs updated (`docs/status-report.md`, this file if a control changes).

## 10. Known vulnerability register

The live list is `docs/audits/2026-10-19-project-audit.md` (AUD-n) and the open items in `docs/todo-later.md`. The
former CURRENT_STATE register (F1–F14, retired 2026-10-23) is closed: F1/F2 (branch ids across organisations) by
`bugfix/tenant-isolation` (`tests/isolation/tenant-routes.test.ts`), F4/F5 (numbering) by per-organisation unique
numbers, the rest by 026–028.
