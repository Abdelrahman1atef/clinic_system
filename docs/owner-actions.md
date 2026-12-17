# Owner actions — commands and steps only the owner runs

Agents (Claude, Codex) stop at these: they touch production, real third-party accounts, secrets, money or legal
decisions, or settings an agent may not change on its own. Each line is ready to run or do; tick it when done. The
decisions behind them are in `docs/todo-later.md`; the full go-live tick list is
`docs/operations/go-live-checklist.md`. Written 2026-10-23 after the final walk and the security check.

## GitHub and CI

- [ ] Turn CI back on: `gh workflow enable CI` (disabled since 2026-10-18; until then the local gate in `AGENTS.md` is the only gate).
- [ ] Protect `master`: GitHub → Settings → Branches → rule for `master` — block force pushes and deletion; after CI is on, require its checks.
- [x] Run the Playwright end-to-end suite once on a machine with enough Docker memory: `cd e2e; npx playwright test` — done 2026-11-10, 22/22 passed.
- [ ] Watch the backup → restore drill pass once: CI's `backup-restore` job runs nightly and on every push to `master` once CI is on (`gh run list --workflow CI`).

## Production secrets and configuration (`deploy/.env`, never committed)

- [ ] Strong values for `JWT_SECRET`, `PLATFORM_JWT_SECRET`, `PUBLIC_CHALLENGE_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `REDIS_PASSWORD`, `DB_APP_PASSWORD`, `DB_BYPASS_PASSWORD`, and `TLS_ASK_TOKEN` when clinic addresses are on — generate each with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
- [ ] `COOKIE_SECURE=true`, `TRUST_PROXY=1` (one proxy: Caddy), `CORS_ORIGINS` = the real app origin.
- [ ] Create the platform master key `deploy/secrets/platform-master-key.json` and back it up **separately** from the database backups.
- [ ] `PLATFORM_ALLOWED_IPS` = your office / VPN only; check `admin.<domain>` answers 404 from anywhere else.
- [ ] Keep `PAYMENT_GATEWAY=none` until the real gateway is chosen (D7) and ZATCA onboarding is done; fill `SELLER_*`.
- [ ] Use a secret store, TLS to Postgres and Redis, and encryption at rest on the hosting you choose (D3).

## First deploy and every deploy

- [ ] Hosting region decided with counsel (D3) before any real clinic's data: record it in the go-live checklist. See `docs/operations/hosting.md` for options and prices.
- [ ] DNS points at the server; Caddy obtained real certificates; in a browser the `clinic_rt` cookie shows HttpOnly, Secure, SameSite=Strict.
- [ ] Before `TENANT_SUBDOMAINS=true`: a wildcard DNS record `*.<APP_BASE_DOMAIN>` pointing at the proxy. Certificates are issued on demand (Caddy asks `GET /internal/tls-ask`, which needs `TLS_ASK_TOKEN` while `EDGE_MODE=caddy`); a wildcard certificate by DNS-01 is an optional alternative if the on-demand rate limits of the certificate authority matter (`docs/operations/tenant-lifecycle.md`).
- [ ] On the server: the deploy `migrate` job runs the roles step (`node dist/cli/db-roles.js` - `npm run db:roles` is for a development checkout, `tsx` is not in the image), then `node dist/cli/rls-check.js` — it must **exit 0 with no `PROBLEM` line** (it always lists the covered and the global tables); `node dist/cli/identity-check.js` before and after deploying 035 only when upgrading a pre-035 database (`docs/operations/identity.md`).
- [ ] Generate the offline `age` key for backups; confirm hourly backups and the heartbeat alert; run the first restore drill and record it in the console (*Health → Restore drills*); repeat every quarter.
- [ ] Confirm how patient documents are encrypted in backups (AUD-10): per-file `age` is now implemented (T071-01 — `backup.sh` writes `<path>.age` and fails the run if the target holds a plaintext file). Confirm that, or say you want an rclone `crypt` remote instead, before real documents are stored.
- [ ] Uptime monitor on `https://<domain>/health/ready`; set `GRAFANA_ALERT_EMAILS`; trigger each alert once; run the logging drill once (console → *Health* → *Run logging drill*).

## People and accounts

- [ ] Create a second platform owner; register two passkeys per operator; then consider turning on *passkey required* (console → *Settings*).
- [ ] Every clinic Owner and Admin enrolls an authenticator and saves the recovery codes.
- [ ] Name an on-call person and have them read `docs/operations/incident-response.md`.
- [ ] Start Meta Tech Provider approval early; each production clinic gets its own WhatsApp number.

## Outside reviews

- [ ] External penetration test (clinic app, API, operator console) before the first paying clinic.
- [ ] Legal review: privacy policy, terms, DPA, the PDPL wording and 30-day deadline, `TENANT_RETENTION_DAYS` (D10), medical-record and audit retention.

## Walk items an agent cannot do

- [ ] Passkeys on a real device (Windows Hello / a phone), the Owner second-factor screens with a real authenticator app.
- [ ] Messages that leave the machine: a real WhatsApp, SMS and e-mail delivery once providers are configured.
- [ ] The front-desk walk with the tester (N20) and the 038 design-partner walk before dermatology moves to *available*.
