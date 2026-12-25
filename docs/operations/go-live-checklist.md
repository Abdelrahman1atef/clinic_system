# Go-live checklist

One checklist, followed once before the pilot clinic's first real day. Every item gets a tick, who did it and the
date — keep this file updated in the repository (or copy the table into your own tracker and link back here); it
is the evidence spec US10 scenario 1 and the pilot-exit sign-off (`docs/operations/pilot-exit.md`) point to.

Legend: ☐ not done · ☑ done.

## A. Hosting and secrets

| # | Item | ☑ | Who | Date | Notes |
|---|---|---|---|---|---|
| A1 | Hosting region/provider decided with counsel (hosting decision D3 — `docs/operations/hosting.md`; the decision register is `docs/saas-docs/ROADMAP_AND_IMPLEMENTATION.md` §6); PDPL transfer rules reviewed | ☐ | | | Provider: ____  Region: ____ |
| A2 | Managed or bundled Postgres/Redis decided (`docs/operations/deployment.md` §4) and which data-loss window applies (managed PITR ≤ 15 min, or bundled + hourly backup ≤ 1 h — D10) | ☐ | | | |
| A3 | Document storage decided: local disk or S3-compatible bucket (`docs/operations/deployment.md` §5) | ☐ | | | |
| A4 | `deploy/.env` filled from `deploy/env.production.example` **before the first `up`** — every variable of `docs/operations/deployment.md` §3's table: `IMAGE_REGISTRY` (blank falls back to `ghcr.io/abdelrahman1atef`, where CI publishes), `IMAGE_TAG`, `JWT_SECRET` (32+ random chars, not a known example), `REDIS_PASSWORD`, `DATABASE_URL`, `DATABASE_BYPASS_URL`, `DATABASE_MIGRATION_URL`, `DB_APP_PASSWORD`, `DB_BYPASS_PASSWORD`, `CLIENT_URL`, `COOKIE_SECURE=true`, `TRUST_PROXY=1`, `PLATFORM_JWT_SECRET`, `ADMIN_URL`, `PLATFORM_ALLOWED_IPS` (space-separated), `PLATFORM_MASTER_KEY_FILE` with the key file created, `PUBLIC_CHALLENGE_SECRET`, `BACKUP_HEARTBEAT_URL`, `SMTP_HOST` (audit 2026-10-25 DOC-OPS-03) | ☐ | | | |
| A5 | Domain DNS points at the server; `SITE_ADDRESS` set; Caddy obtained its TLS certificate (`curl -I https://<address>` returns a valid cert, not Caddy's internal CA) | ☐ | | | |
| A6 | `SUPPORT_PHONE` / `SUPPORT_WHATSAPP` / `SUPPORT_EMAIL` set to a contact staff can actually reach (`docs/operations/support.md`) | ☐ | | | |
| A7 | `ERROR_TRACKING_DSN` decided (set to a self-hosted/in-region tracker, or deliberately left empty) | ☐ | | | |

## B. First deploy and Owner

| # | Item | ☑ | Who | Date | Notes |
|---|---|---|---|---|---|
| B1 | `docker compose -f deploy/compose.yaml --env-file deploy/.env up -d` (+ `--profile local-services` / `--profile local-s3` as decided) — `migrate`, `api`, `web` healthy | ☐ | | | |
| B2 | `GET https://<address>/health/ready` answers ready | ☐ | | | |
| B3 | `bootstrap` run once for the organisation; refuses a repeat run; audit log shows *bootstrap* (`docs/operations/deployment.md` §7) | ☐ | | | Owner e-mail: ____ |
| B4 | First Owner signed in over HTTPS; `clinic_rt` cookie present with `HttpOnly`/`Secure`/`SameSite=Strict` | ☐ | | | |

## C. Backups verified and restore drill

| # | Item | ☑ | Who | Date | Notes |
|---|---|---|---|---|---|
| C1 | `backup` service running; one hourly backup confirmed in `$BACKUP_REMOTE/hourly/` and the heartbeat received (`docs/operations/backup-restore.md` "Schedule and retention") | ☐ | | | |
| C2 | Offline private `age` key generated and held by the owner (never on the server) — recorded who holds it and where. **Two copies in two places**, and `check-key.sh` returns `OK` against the clinic's own target (`docs/operations/local-backup-keys.md`; on a local installation `--init` refuses to leave the key on the machine, and this line is the confirmation it cannot prove) | ☐ | | | Copy 1: ____ Copy 2: ____ Check-key date: ____ Custody recorded (`custody-record`, `first-day-setup.md` §9): ____ |
| C3 | Restore drill K1 (`docs/operations/backup-restore.md` *Drill K1*) on an isolated VM with the real private-key holder: `restore.sh` printed no `PROBLEM` line from `rls-check` and `verify-restore: OK` (every table, migration and storage key matching); the API started against the restored copy | ☐ | | | RTO: ____  RPO: ____ |
| C4 | **Patient documents in the backup remote** (audit AUD-10, BKP-03): today `$BACKUP_REMOTE/files/` holds them **unencrypted**. Decided and recorded before real documents are stored — an rclone `crypt` remote, per-file `age` (implemented in T071-01, awaiting the owner's confirmation), S3 server-side encryption with its own versioning, or documents kept out of this remote — and the public site's "encrypted backups" wording matches the decision | ☐ | | | Decision: ____ |
| C5 | Backup bucket with Object Lock or versioning, and credentials on the server that cannot delete locked versions (audit OPS-02) | ☐ | | | |
| C7 | **Windows installation**: the setup asked for the backup folder and the key media, and the folder it wrote is the one on *Clinic data*. A folder on the clinic data's own disk is allowed only with the page's tick recorded (`BACKUP_TARGET_SAME_DEVICE=1`), and that copy protects against a deletion or a bad migration and **not** against the disk failing — the screen says so beside the last successful backup (`docs/operations/windows-restore-same-machine.md`). The Docker path still refuses a system-disk target outright | ☐ | | | Destination: ____ On the data's disk (ticked / not): ____ |
| C6 | On the S3 driver: **versioning is on for the document bucket** (non-current versions kept ≥ 30 days; `docs/operations/deployment.md` §5 step 0) and the API's key cannot delete versions (audit OPS-03) | ☐ | | | |

## D. Monitoring and support

| # | Item | ☑ | Who | Date | Notes |
|---|---|---|---|---|---|
| D1 | An uptime/external monitor polls `GET /health/ready` and alerts on 503 or no answer | ☐ | | | |
| D2 | Backup heartbeat (`BACKUP_HEARTBEAT_URL`) wired to an alert on a missed ping | ☐ | | | |
| D3 | Support contact (A6) reachable and tested end to end: a staff member can reach it from the in-app Help guide | ☐ | | | |
| D4 | Incident-response runbook read by whoever is on call (`docs/operations/incident-response.md`) | ☐ | | | |
| D5 | Observability stack (feature 029) started, `GRAFANA_ALERT_EMAILS` set, each alert drilled and confirmed delivered (`docs/operations/logging.md#alerts`) | ☐ | | | |
| D6 | Production log drill run from the console's Health page, found by reference within 60 seconds (`docs/operations/logging.md#the-logging-drill`) | ☐ | | | |
| D7 | `LOG_RETENTION_DAYS` set deliberately (default 30, 7–90 allowed) | ☐ | | | |
| D8 | Confirm the D14 budgets under 50 users on the production server (API on its own cores or several processes, dedicated database): `npx tsx scripts/perf-timing.ts` for one user, then `scripts/load-test.ts --users 50 --duration 120`, nothing else running on the machine | ☐ | | | On the development machine (one Node API, the load generator and Postgres sharing 100% CPU) one user was inside every budget and 50 users were not (21.9 requests per second, p95 1.3 to 2.1 s): `docs/operations/phase6-retest.md` §2 |
| D9 | **WhatsApp**: the message templates the clinics send (reminders, confirmations, prescriptions, invoices) are approved by Meta under the exact names the templates use, in Arabic and English (audit MSG-09) | ☐ | | | Names: ____ |
| D10 | **SMS**: a registered sender ID per country served, including a separate promotional sender ID where the regulator requires one (Saudi Arabia: CST) - the owner registers it, the clinic's SMS setting carries it (audit MSG-09, C6-11) | ☐ | | | Sender IDs: ____ |
| D11 | **E-mail**: SPF, DKIM and DMARC published for the sending domain (`EMAIL_FROM`) and a test reset mail lands in an inbox, not spam; `SMTP_HOST` set (alert obs-mail-not-configured) (audit MSG-09, C7-26) | ☐ | | | |

## E. Clinic set-up (first day)

Full steps in `docs/operations/first-day-setup.md`.

| # | Item | ☑ | Who | Date | Notes |
|---|---|---|---|---|---|
| E1 | Organisation profile (name, e-mail, phone, logo; Arabic name, timezone and country confirmed as set by `bootstrap` — the page has no field for them; currency in E5) | ☐ | | | |
| E2 | Branch, rooms/chairs and working hours (incl. holidays) set up | ☐ | | | |
| E3 | Staff users created with the right roles | ☐ | | | |
| E4 | Services and pricing (incl. per-provider fees where they differ) | ☐ | | | |
| E5 | Billing settings (VAT rate, citizen exemption, default fees, payment terms in days, currency) — *v1.47*: every doctor's consultation fees chosen (0 = free) and the settings saved once; the dashboard's *Finish setup* card shows no step *Needed before work* and the bar is gone | ☐ | | | |
| E6 | Message templates and communication settings (send window, automations, provider — or deliberately left `none`; `log` is refused in production because it reports messages as sent that never leave) | ☐ | | | |
| E7 | Existing patients imported (or decided not to) — `docs/operations/first-day-setup.md` §7 | ☐ | | | |
| E8 | *Payment before the waiting room* (v1.35, spec §8 rule 22) — it is ON by default in every clinic, existing ones included, with the amount *Full patient share*: once a doctor's consultation fee is above 0, a checked-in patient waits under *Awaiting payment* until the fee is paid or the desk lets them in with a reason. Decide it for this clinic (*Billing settings → Payment before the waiting room*: off, *Any payment*, or *Full patient share*) and tell the front desk | ☐ | | | |

## F. Repository hygiene

| # | Item | ☑ | Who | Date | Notes |
|---|---|---|---|---|---|
| F1 | Branch protection configured on `master` (see below) | ☐ | | | |
| F2 | CI green on the commit being deployed (`lint-types`, `server-test`, `web-test`, `migrations`, `build`, `e2e`) — **while CI is switched off** (since 2026-10-18): the full local gate (`AGENTS.md` §3) and `npm audit --omit=dev` run on that commit, logs kept in the release record (`docs/operations/release-rollback.md`) | ☐ | | | Commit: ____ |

### Branch protection on `master`

This project pushes feature work straight to `master` with `git merge --no-ff` (no pull requests — owner decision
2026-09-21, `docs/rules.md` §9), so branch protection here protects **history**, not a pre-merge gate (GitHub
only evaluates required status checks at merge time, so they cannot block a direct `git push`). Configure both of
the following under the repository's **Settings → Branches → Branch protection rules → Add rule** (pattern
`master`):

1. **Block force pushes** — prevents a push from rewriting history that CI already validated.
2. **Require status checks to pass before merging** (select `lint-types`, `server-test`, `web-test`,
   `migrations`, `build`, `e2e`) and **Require branches to be up to date before merging** — these apply
   if anyone later opens a pull request into `master` (e.g. a contributor without direct push access), and they
   document the bar every commit on `master` is expected to clear.
3. Optionally, **Restrict who can push to matching branches** to the owner/deploy account(s), if other
   contributors should go through a pull request instead.

Because direct pushes bypass check #2, the actual gate for this team's workflow is procedural: never push to
`master` without first running the same jobs locally (`npm run lint`, `npm test`, `npm run build` in both
workspaces) and confirming the feature branch's own CI run was green. Treat a red run that appears on `master`
after a push as an immediate fix-or-revert, not something to leave open.

## G. Multiple clinics and the operator console (feature 027)

- [ ] `admin.<domain>` resolves, `PLATFORM_ALLOWED_IPS` lists only your office / VPN, and a request from elsewhere gets a plain 404.
- [ ] `deploy/secrets/platform-master-key.json` exists, is backed up **separately** from the database, and the API started in production.
- [ ] The first platform owner signed in, saved the recovery codes, and a second owner exists (so one lost device never locks everyone out).
- [ ] **WhatsApp for clinics**: becoming a Meta *Tech Provider* (app review, business verification) is a lead-time item — start it
  early. Until Embedded Signup is approved, support connects each clinic's number by hand (Channels tab → credentials → Verify).
  044: the credentials need the number's Meta **app secret**; after saving, the console shows the number's webhook address and
  verify token (again from *Webhook*) — enter both in that Meta app (WhatsApp → Configuration → Webhook) and subscribe to
  `messages`, then send a STOP reply from a test phone and check the patient's marketing consent turned off.
- [ ] **Embedded Signup numbers**: `META_APP_ID`, `META_APP_SECRET`, `META_EMBEDDED_SIGNUP_CONFIG_ID` and `META_WEBHOOK_VERIFY_TOKEN`
  are all set (the API refuses to start with only some); the platform's Meta app webhook points at
  `https://<app host>/api/v1/webhooks/whatsapp` with `META_WEBHOOK_VERIFY_TOKEN` and is subscribed to `messages`.
- [ ] **Hosting region (decision D3) still blocks a second real clinic**: do not onboard another real organisation until the
  region question for patient data is settled (see section 1 of `deployment.md`).
- [ ] The platform's own shared sender (`platform_default`) is used only for pilots: each production clinic has its own number.

## H. Plans, isolation and operator security (feature 028)

- [ ] **Database roles**: the deploy `migrate` job ran `node dist/cli/db-roles.js` (`npm run db:roles` only works in a development checkout), the API connects as `clinic_app` and
  `DATABASE_BYPASS_URL` as `clinic_bypass`; `node dist/cli/rls-check.js` **exits 0** and prints no `PROBLEM` line (it lists
  the covered and the global tables; a `PROBLEM` line means a clinic table without a forced policy or a role that can
  bypass it).
- [ ] `DB_APP_PASSWORD` and `DB_BYPASS_PASSWORD` are set in production secrets (`db-roles` in the `migrate` job refuses to run without them; the API itself no longer receives them, SEC-08).
- [ ] Every clinic is on the intended plan (the pilot clinic: Enterprise) — **Clinics → the clinic → Plan & limits**.
- [ ] Each platform administrator registered a **passkey** (My account → Passkeys); consider turning on *Passkey required* in
  **Settings** once every operator has two.
- [ ] The Owner and Admins of each clinic set up their authenticator and saved the recovery codes.
- [ ] `TRIAL_DAYS`, `TRIAL_GRACE_DAYS` and `LEAD_RETENTION_MONTHS` reviewed; the daily job runs (`trials-tick`).

## I. Public site and self-service sign-up (feature 031)

Runbook: `docs/operations/public-site.md`.

- [ ] `PUBLIC_SITE_ADDRESS` (Caddy's third site) and `PUBLIC_SITE_URL` set; the site's DNS record points at the server.
- [ ] `PUBLIC_CHALLENGE_SECRET` set (≥ 32 random characters — the API refuses to start without it in production).
- [ ] `SIGNUP_ENABLED` (API) and `PUBLIC_SIGNUP_ENABLED` (web image build) decided together — `false` until you want
  self-service trials.

## J. Subscription billing (feature 032)

Runbook: `docs/operations/billing.md`.

- [ ] Payment gateway (decision D7): `PAYMENT_GATEWAY=none` until a real driver exists (card subscribing answers
  *online payment is not available*; bank transfer from the console still works).
- [ ] ZATCA onboarding done and a real e-invoicing provider switched on — **no real provider exists in the code yet**:
  `EINVOICE_PROVIDER` accepts only `sandbox` (`server/src/config/env.ts`), so today platform invoicing in production stays
  on the sandbox with `ALLOW_SANDBOX_EINVOICING=true` (044: production refuses the sandbox otherwise, and its documents
  print as *Test document — not a tax invoice*). A real provider needs a code change first (`billing.md`, *E-invoicing*).
- [ ] `SELLER_NAME` / `SELLER_NAME_AR`, `SELLER_VAT_NUMBER`, `SELLER_CR_NUMBER`, `SELLER_ADDRESS`, `SELLER_CITY` hold the
  operator's real legal details (placeholders until D12). **Blocker for any real platform invoice**: since #177 the
  start-up check for placeholders runs with or without `ALLOW_SANDBOX_EINVOICING`, so the API refuses to start while
  they hold the fake details (VAT `300000000000003`, "King Fahd Road") — a start that boots always has real seller data.

## K. Clinic data lifecycle and addresses (feature 034)

Runbook: `docs/operations/tenant-lifecycle.md`.

- [ ] `TENANT_RETENTION_DAYS` set deliberately (default 90 — a placeholder until decision D10).
- [ ] Clinic addresses: `TENANT_SUBDOMAINS=true` only with `APP_BASE_DOMAIN` and a wildcard DNS record
  `*.<APP_BASE_DOMAIN>`; certificates come on demand per host (a wildcard DNS-01 certificate through a Caddy DNS plugin
  is the alternative if Let's Encrypt rate limits ever matter).
- [ ] `TLS_ASK_TOKEN` set (≥ 32 random characters) — required in production whenever `EDGE_MODE=caddy` (the default), clinic addresses on or not; the API refuses to start without it.

## L. Identity and memberships (feature 035)

Runbook: `docs/operations/identity.md`.

- [ ] **Not applicable to a fresh install** (a database created from 035 on). Upgrading a pre-035 database:
  `node dist/cli/identity-check.js` from the **new** image **before** the 035 deploy (no e-mails that differ only by case;
  the *Staff rows* figure matches the real number — `0` means it did not read through the bypass connection) and again
  **after** it (one person per staff row, no orphan, no e-mail drift) — `docs/operations/identity.md`.

## Owner sign-off

Once every box above is ticked:

Signed: ____________________  Role: ____________________  Date: ____________________
