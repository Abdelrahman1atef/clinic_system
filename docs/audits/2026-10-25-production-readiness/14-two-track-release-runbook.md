# 14 — Two-track release runbook

**Commit:** `75bdd10`. **Track A** (backend + web) is real and described against the scripts in `deploy/`. **Track B**
(iOS/Android) is **NOT PRESENT**; its section is a template for the day a mobile client is approved.

## 1. Roles

| Role | Track A | Track B (future) |
|---|---|---|
| Release owner | **not yet named** — owner to assign | same, plus store-account owner |
| Approver(s) | owner (Lane 3 items), clinician (clinical changes), accountant (money changes) | + legal (store privacy forms), security |
| On-call | **not yet named** (OPS-01) | + mobile crash triage |
| Key / signing custody | age key, platform master key (OPS-04) | Apple certificates/profiles, App Store Connect API key, Play upload key |

## 2. Track A — centralized deployment

### 2.1 Before the release (gate)

1. Branch merged to `master` per AGENTS.md §2; record **SHA**.
2. Local gate of AGENTS.md §3 on that SHA (server one file per process, client/admin/landing/kit, bundle budgets,
   migration checks) **plus** `npm audit --omit=dev` (0 high), `docker compose -f deploy/compose.yaml build` for
   **api, web and backup** (BKP-01), E2E on staging (TST-01). Attach logs to the release record. When CI is re-enabled,
   CI green on the SHA replaces the local log (REL-01).
3. Migration review: `node scripts/check-migration-safety.mjs --base <previous release SHA>` (not `origin/master`,
   which makes it a no-op on `master` — REL-03); review enum additions by hand.
4. Images tagged with the SHA (never `latest`); record digests.
5. Owner approvals for Lane 3 content; maintenance notice if a migration locks large tables.
6. Fresh backup confirmed (heartbeat < 1 h) — `deploy.sh` does not take one (REL-02).

### 2.2 Deploy

1. `deploy/scripts/deploy.sh <sha-tag>` → pull (**must succeed** — today a failed pull is ignored and Compose builds
   from the checkout, REL-02) → `migrate` (roles → migrations → roles) → `api` → `web` → `backup`.
2. Watch: `/health/ready` 200 from outside; error rate; logs for `APP_VERSION`.
3. Smoke tests (`07` §4) within 15 minutes.

### 2.3 Halt / rollback decision tree

```
Migration failed? ── yes → stop; previous API still serving; fix forward. 
        │ no
API not ready within 5 min? ── yes → rollback.sh now (previous container is already replaced today).
        │ no
Smoke test failed / error spike / clinical or billing incident?
        ├─ schema change additive and no new enum value written → rollback.sh
        ├─ new enum value already written, or 035-style non-additive change → forward fix
        │   (or restore with an owner decision on the data-loss window)
        └─ security incident → incident-response.md (revoke sessions, rotate secrets, notify per counsel)
```

### 2.4 After

Record the release (SHA, digests, gate logs, approvals, start/end times, incidents) in `docs/status-report.md`; keep
the previous images available (`.release-previous`); confirm the next hourly backup heartbeat.

### 2.5 Pilot rollout

One pilot clinic (Saudi, SAR) with the mitigations of `09` 0.13; daily check of errors, failed messages, backup
heartbeat; weekly review with the clinic; exit criteria `docs/operations/pilot-exit.md`.

## 3. Track B — immutable mobile release (FUTURE / NOT PRESENT)

### 3.1 Prerequisites (none exist today)

Approved mobile scope and threat model; OpenAPI contract + version handshake + mobile auth transport (`13` §3);
store accounts owned by the organisation; privacy disclosures (App Store privacy labels / Play Data safety) approved by
counsel; account-deletion path in-app (+ web resource for Google Play) that separates identity deletion, membership
removal, tenant cancellation and patient-record retention; crash reporting with PHI redaction proven by a synthetic
crash; synthetic reviewer tenant (`demo-clinic`).

### 3.2 Stages

| Stage | iOS | Android | Gate to next stage |
|---|---|---|---|
| Internal QA | internal TestFlight group | Play internal testing | device matrix (min/target OS, low/high end, phone/tablet), AR/EN, RTL, accessibility, offline/weak network, process death; security review |
| Closed beta | external TestFlight group (beta review) | Play closed testing | crash-free sessions ≥ target, sign-in success ≥ target, no clinical/billing incident, staff feedback |
| Production | App Review → phased release for automatic updates (1/2/5/10/20/50/100 % over 7 days; pausable; manual updates still possible) — https://developer.apple.com/help/app-store-connect/update-your-app/release-a-version-update-in-phases | staged rollout of updates at chosen percentages, halt possible — https://support.google.com/googleplay/android-developer/answer/6346149 | thresholds below at each step, with hold times |

A first release is not an update: phased/staged controls apply to updates. Review lead times are provider-defined
and not guaranteed — record observed times, never assume 24–72 h.

### 3.3 Monitoring thresholds (to be set by the owner before the first binary)

Crash-free sessions, ANR rate (Android), sign-in success, API 4xx/5xx by build, failed submissions, clinical or billing
incidents, support tickets — each with a halt threshold and an owner.

### 3.4 Halt / kill switch / forced upgrade

Halting a rollout stops further distribution only; installed binaries persist. Mitigations in order: remote feature
flag off (per build), server-side refusal of a dangerous capability, read-only safe mode, soft-update prompt, hard
block only for a verified security/safety need with an escalation path for clinicians needing urgent record access,
emergency patched build, backend compatibility kept for the support window, support communication.

## 4. Track A ↔ Track B comparison

| Dimension | Track A — backend/web | Track B — iOS/Android |
|---|---|---|
| Distribution | Compose deployment of api/web images on one VM; SPA served by Caddy | NOT PRESENT |
| Release timing | minutes, bounded by migrations and the gate | NOT PRESENT (store review, no guaranteed SLA) |
| Rollback | `rollback.sh` to the previous tag; not a database rollback | NOT PRESENT (halt + flags + new build) |
| Configuration | env file + feature flags (`modules/feature-flag`) | NOT PRESENT |
| Backwards compatibility | SPA ships with the API; open tabs until reload | NOT PRESENT |
| Launch gate | `00-executive-decision.md` Track A pilot / launch | **NOT PRESENT** |
