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

## 3. Safety (Story 4)

- Run the patient-guard test and the masking table test (§1).
- Trigger the "e-mail not configured" path (`POST /auth/forgot-password` with SMTP unset): the line is `mail.not_configured`
  with `kind` and `length` only — **no link, no address**.
- Send a message with the `log` driver: the line has `message_id`, `channel`, `length` only.
- Search the dev output for `@`, `+966`, `reset-password?token` → nothing.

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
| Automated suites | |
| 60-second test (10 tries) | |
| Store outage (10 min) | |
| Alert drill | |
| D14 budgets with new logging | |
