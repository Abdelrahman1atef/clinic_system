# Quickstart — 029 Production Observability

Validation guide. Contracts: `contracts/*.md`; shapes: `data-model.md`; decisions and the gap audit: `research.md`.

## Prerequisites

```powershell
docker compose up -d                       # postgres + redis (dev)
cd server; npm install
# secrets for the log screen (once)
mkdir ..\deploy\secrets; Set-Content ..\deploy\secrets\grafana_admin_password "<a strong password>"
```

## 1. Automated checks

```powershell
cd server
npx jest tests/observability --maxWorkers=1 --forceExit           # schema, events catalogue, masking, patient guard, errors, jobs, outbound, drill route
npx jest tests/architecture --maxWorkers=1 --forceExit      # no console.*, literal messages, no bodies/headers/patient in logger calls
npx jest tests/platform/matrix tests/platform/audit --maxWorkers=1 --forceExit   # health:drill row, platform audit action
npx jest --maxWorkers=1 --workerIdleMemoryLimit=1200MB --forceExit              # whole suite (folder by folder if memory is tight)
npm run lint; npm run typecheck
cd ../admin; npx vitest run src/test/Health.test.tsx; npm run typecheck
```

## 2. Line schema locally (Story 2)

```powershell
cd server; $env:LOG_FORMAT='json'; npm run dev
curl -i http://localhost:5000/health                      # body has "version"
curl -i -H "X-Request-Id: BADVALUE\nX" http://localhost:5000/api/v1/auth/status   # response reference ≠ BADVALUE (TRUST_PROXY=0)
```

Expect every output line to be JSON with `timestamp`, `level`, `message`, `service`, `env`, `version`; signed-in requests add
`user_id`, `organization_id`; one `app.heartbeat` per minute.

**Run 2026-10-18** (Windows, local dev server, `LOG_FORMAT=json`): a pending migration (028's `row_level_security`, not
yet applied to this dev database) crashed the first start — applied with `prisma migrate deploy`, unrelated to 029.
After that: `GET /health` → `"version":"95f239693b7a"` ✓. `X-Request-Id: BADVALUE%0AX` with `TRUST_PROXY=0` → ignored,
fresh 8-character reference returned ✓. Every line was one JSON object with `timestamp`/`level`/`message`/`service`/
`env`/`version`; `app.heartbeat` fired with live queue backlog counts; `job.started`/`job.succeeded` on real
`communication:tick`/`campaign:tick` ticks; `outbound.call` on the `whatsapp` log driver.

## 3. Safety (Story 4)

- Run the patient-guard test and the masking table test (§1).
- Trigger the "e-mail not configured" path (`POST /auth/forgot-password` with SMTP unset): the line is `mail.not_configured`
  with `kind` and `length` only — **no link, no address**.
- Send a message with the `log` driver: the line has `message_id`, `channel`, `length` only.
- Search the dev output for `@`, `+966`, `reset-password?token` → nothing.

**Run 2026-10-18**: `POST /auth/forgot-password` for a real account → `mail.not_configured`
(`kind:"reset", length:279`), no address/subject/link anywhere in the log; the same request's `whatsapp` log-driver
messages (triggered by the communication automations) carried only `message_id`/`channel`/`length`. A deliberate
wrong-password sign-in (via the clinic app in the local Chrome browser, extension) produced
`auth.login.failed` (`reason:"wrong_password"`) with no typed e-mail or password anywhere, same `reference` as its
`http.request` line. Full server log (`grep -c "@\|reset-password?token\|966[0-9]\{8,9\}"`) → 1 hit, the harmless
`npm run dev` startup banner line. **Console drill** (admin, local Chrome, signed in as the platform owner via
*Dev sign-in*): *Run logging drill* on the Health page → reference `447FAT08` shown with a copy button, no step-up
prompt (dev quick-login auto-grants step-up by design); server log shows `drill.error` (`synthetic:true`),
`http.request` and `platform.action` (`health.log_drill`) all sharing that reference within the same second.

## 4. Central stack (Story 5)

```powershell
cd deploy
docker compose -f compose.yaml -f compose.observability.yaml --profile local-services --env-file .env.staging up -d
```

- Open `https://logs.localhost` (from an allowed address) → Grafana sign-in; the default `admin/admin` does not work.
- *Request by reference* dashboard: paste a reference from a response header → API lines + the proxy line, in order.
- Outage test: `docker compose … stop loki`; make 50 requests over 10 minutes; `start loki`; all 50 references are found
  within a few minutes; API p95 unchanged during the outage.
- From a non-allowed address: `logs.<host>` answers 403.

## 5. Alerts drill (Story 6)

| Trigger | Expected |
|---|---|
| `docker compose … stop api` for 11 minutes | `obs-logs-stopped` e-mail within 12 minutes; clears after restart |
| `npx tsx scripts/log-drill.ts --errors 60` (writes 60 non-synthetic test errors in 2 minutes, development/staging only) | `obs-error-spike` within 7 minutes |
| 12 failed sign-ins from one address in 2 minutes | `obs-signin-burst` naming the address and count |
| SMS gateway URL pointed at a closed port, send 5 messages | `obs-dependency-failing` for `sms_gateway` |

## 6. Production drill (Story 7)

Console → *Health* → *Run logging drill* (platform owner, step-up) → reference shown → *Request by reference* finds the
`drill.error` line in under 60 seconds. Or: `LOG_DRILL_TOKEN=<token> node dist/cli/log-drill.js` → `found in <n> s`.

## 7. Final acceptance (SC-001)

Ten times: pick a reference from any response header or error message; time from paste to seeing every line with user, clinic,
timings and error. Record the ten timings below.

## Recorded results

| Check | Result |
|---|---|
| Automated suites (T063, final gate) | 2026-10-18, one Jest process per folder (`platform` per file; a single process over several folders stalls silently on this machine, as 028 found): **all 362 server suites — 6 532 passed, 0 failed, 10 skipped** (S3/MinIO-only, segmentation perf). Fixed on the way: `tests/communication/channels.test.ts` (asserted the log driver's old recipient + preview line and an e-mail without `kind` — now asserts the 029 contract), plus earlier `tests/cli/production-guard.test.ts`, `tests/architecture/envelope.test.ts` and the rewritten `tests/observability/redaction.test.ts`. `tests/platform/perf.test.ts` (`/auth/status` p95 < 50 ms) missed by 0.08 ms once under load, passed on two re-runs (42–45 ms). Admin Vitest 216/216 (26 files). oxlint exit 0 server + admin (pre-existing warnings only). `tsc` clean and `npm run build` green for server and admin. `check-migration-safety`: no new migrations. Client not touched by 029. |
| SC-003 sweep | 2026-10-18: `tests/observability`, `tests/auth`, `tests/mfa`, `tests/communication` and `tests/platform/{auth,support,health,admins}` re-run with a debug-level file sink on the real logger (survives each test's own capture) — **2 147 lines, zero hits** for e-mail, phone, national id, Luhn-valid card, JWT, bearer token, reset link, password value and the fixtures' patient names. |
| D14 budgets with new logging (T064) | 2026-10-18: built API (`dist/server.js`) as `clinic_app` (RLS on), `CACHE_BYPASS=true`, `LOG_FORMAT=json` to a file (352 access lines written), 026 pilot-plus dataset on the dev database, 50 calls each. p50 / p95 ms — patients/search 29 / 38, appointments (day) 36 / 44, appointments/today 32 / 41, patients/:id/summary 57 / 95, invoices 105 / 158, audit-logs 156 / 217, reports/dashboard 52 / 66 — **all within budget** and at or below 028's RLS-on numbers (the dataset's "today" is now in the past, so the two appointment reads return fewer rows than in 028's run). |
| 60-second test (10 tries, SC-001) | 2026-10-18, staging stack: ten real references (nine signed-in requests — 200, 404, 400 — and one failed sign-in) looked up with the *Request by reference* panel's own query through Grafana as a **Viewer** account: answers in **116, 29, 28, 28, 29, 30, 28, 42, 28, 27 ms**; every look-up returned the proxy line and the API line with `user_id`, `organization_id`, duration and status (the failed sign-in also `auth.login.failed reason=wrong_password`, no e-mail). The click-through in the Grafana screen was **not** timed: only a remote (macOS) browser was connected to the extension and this project uses the local browser only — owner item. Earlier (§3) the console drill button was verified on the dev server. |
| Store outage (10 min) | 2026-10-18, Docker Desktop, staging stack (`APP_ENV=staging`, images built at `95f239693b7a`): Loki stopped 10:05:44–10:16:02, 50 requests (one per 12 s) — API p50 ≈ 45 ms avg, max 266 ms (unaffected). 60 s after Loki restarted: **50/50** API lines and **50/50** proxy lines found by reference. Zero lost. |
| Alert drill | 2026-10-18 (mail sink = throw-away Mailpit container): **obs-signin-burst** — 12 failed sign-ins at 10:18:38 → e-mail 10:20:07 naming the address and count (no typed e-mail anywhere in the store), resolved 10:26. **obs-logs-stopped** (API stopped 10:18:45–10:30:25) — last heartbeat 10:18:33, detected at the 10:29:30 evaluation, e-mail 10:31:24 (group interval then 2 m, now 1 m), resolved 10:33. Also fired while Loki was down (query error → Alerting) at 10:07, resolved on recovery. **obs-error-spike** fired 10:02 on real start-up errors (missing master key), resolved 10:18. The remaining rules, the `--errors` spike drill and the `obs-logs-stopped` re-drill were done on a fresh stack the same evening — see *Notes — second drill* below: **all seven rules have now fired and e-mailed in a drill**. |

### Notes — §4 / §5 local run (2026-10-18)

- Proxy and API lines of one request carry the same `reference`; a browser-sent `X-Request-Id` was ignored; the proxy line's
  query read `?…`; `/health*` lines were absent from the store; labels in the store: `service`, `env`, `level` only (Loki's own
  `service_name` discovery turned off).
- `https://logs.localhost` from an address outside `PLATFORM_ALLOWED_IPS` → **403**; from an allowed address → Grafana sign-in;
  `admin/admin` → 401; the secret-file password → 200.
- All seven rules reported `health: ok`; all seven dashboards provisioned.

### Notes — second drill on a fresh staging stack (2026-10-18 evening)

Images rebuilt from the final code (`clinic-api`/`clinic-web` at `95f239693b7a` + working tree), `APP_ENV=staging`,
throw-away secrets, `LOG_DAILY_BUDGET_MB=1` for the volume drill, Mailpit as the mail sink; all seven rules `health: ok`,
API start-up with no warning or error line.

| Rule | Trigger | Result |
|---|---|---|
| obs-error-spike | `docker compose run --rm --no-deps api node dist/cli/log-drill.js --errors 60` 20:15:06–20:17:07 | firing at the 20:16 evaluation, e-mail **20:16:22** (~1 min); resolved 20:22:52 |
| obs-process-crash | a second API instance in a one-off container (`require('./dist/server.js')`, then an uncaught error after 20 s) — the real `server.ts` handler wrote `process.crashed` and exited 1 at 20:15:40 | e-mail **20:16:25**; resolved 20:21:25 |
| obs-volume-budget | 4 000 requests through the proxy (1 MB drill budget) 20:15:49–55 | e-mail **20:17:28** naming the services over budget (`api`, `web`, later `loki`) |
| obs-dependency-failing | the real HTTP-SMS driver (`dist/shared/channels/http-sms`) sending 5 messages to a closed port from a one-off container | first try **not collected** — the 3-second container exited before Alloy's 15-second discovery (runbook: *Short one-off containers*); re-run with the container kept alive 50 s: sends ~20:17:56, e-mail **20:19:21** naming `sms_gateway`; the stored line carries `target`, `error_class`, stack frames — no recipient, no text |
| obs-logs-stopped (re-drill after the `group_interval` fix) | API stopped 20:28:41, last heartbeat 20:28:17 | e-mail **20:39:47** — 11 min 30 s after the last heartbeat (11 min 6 s after the stop), **inside SC-004's 12 minutes** (the first drill, before the fix, took ~12.8 min); API restarted 20:40:08, resolved e-mail 20:42:47 |
| CLI drill (§6) | `log-drill.js` as a project container on the `observability` network, three runs | `found in 12 s`, `12 s`, `14 s` |

Fixed after this drill: the dependency alert's summary printed `sms_gateway[no value][no value]` (absent `channel` /
`queue` labels echoed) — the template now prints only the labels present; re-checked live: `5 failed calls or deliveries
in the last 5 minutes (target sms_gateway)`. Seen, not changed: lines from Loki and Grafana that carry their own JSON
`service` field (e.g. `cluster`, `http`) are labelled with it — still low-cardinality, noted in `docs/todo-later.md`.
