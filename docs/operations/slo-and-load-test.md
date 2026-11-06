# Service levels and the load test (audit OPS-09, finish-plan decision D22)

The 026 budgets were measured once, one request at a time, on a development machine (`scripts/perf-timing.ts`). Since then row-level security (028), identities (035),
payment before the waiting room (039) and the waiting room itself (041) added work to every query, and nobody had measured many users at once. This page fixes the
numbers we promise and the test that checks them.

## The service levels (D22, for the pilot)

| Level | Target | Measured by |
|---|---|---|
| Availability | **99.5 % a month** (about 3 h 36 min of downtime in a 30-day month) | the external uptime monitor on `GET /health/ready` (go-live checklist A-items) |
| Latency under load | **p95 within the D14 budgets** with 50 concurrent users: **500 ms** for the busiest reads, **1 s** for the dashboard | `npm run load-test` (below) |
| Failed requests under load | **at most 0.5 %** (a 5xx or no answer) | the same run |
| Backup freshness and restore | as `docs/operations/backup-restore.md` (hourly backup, a restore rehearsal before go-live and every quarter) | the heartbeat and the restore drill |

The budgets are for the busiest reads: today's board, patient search, a patient's summary, a calendar day, the invoice list, the dashboard and the audit log
(`scripts/perf-timing.ts` lists them). Writes (a booking, a payment) are not in the load mix yet: they are small, serialised per provider-day or per patient, and covered by
the race tests; add them when a real load shows reads are not the limit.

## Running the load test

**When:** before the first paying clinic, after any release that changes a hot query, and when the reference host changes. It describes the code you are about to ship, so run it
on the release candidate and on nothing else running on the host - it needs the whole machine.

**Where:** the reference host (the size `docs/operations/hosting.md` recommends for the pilot), from a second machine on the same network, so the test's own work does not
compete with the API. Never against a live clinic's data.

1. Stage the dataset (development / staging database only): `npx tsx scripts/perf-data.ts` (10-20 minutes; creates the organisation *Pilot Plus (026)* with about 20,000 patients,
   60,000 appointments, 45,000 invoices and a million audit rows, owner `pilot.owner@clinic.com`; a second run finds it complete). It refuses a `*_test` database.
2. Raise the API's own rate limit for the run: the test signs in as one account from one address, so `RATE_LIMIT_API` (default 1200 a minute per address) would answer 429 to
   most of it. On the test host set `RATE_LIMIT_API=1000000` and restart the API. A 429 is counted as *throttled*, not as a failure, and an endpoint that was mostly
   throttled fails the run ("only N answered requests") instead of passing on a few lucky ones.
3. Run it twice, and keep both results: `CACHE_BYPASS=true` on the API first (the database's own speed, R17), then without it (what a clinic gets).

   ```
   cd server
   npm run load-test -- --base-url https://staging.example.com --email pilot.owner@clinic.com --password '<the staging password>' --users 50 --duration 120 --ramp 15
   ```

   Flags: `--users` (default 50), `--duration` seconds (default 60), `--ramp` seconds to bring the users in (default 10), `--think-ms` the pause between a user's requests, on
   average (default 1000: every user acts about once a second, a harder pace than a real front desk).
4. Read the table: per endpoint the count, failures, throttled answers, p50 / p95 / p99 / max in milliseconds, and the budget. The run exits **1** when an endpoint's p95 is over its
   budget, when more than 0.5 % of the requests failed, or when an endpoint got too few answers to have a p95.
5. Record the result in `docs/operations/pilot-exit.md` (date, release, host size, both tables). A number older than the last change to a hot query is not a number.

## Reading a failure

- *p95 over budget on one endpoint*: that read got slower under concurrency - look at its query plan (the dataset's indexes, `docs/audits/.../` TEN and OPS notes) before adding hardware.
- *A rising failure rate with the p95 fine*: connection pools. The API client and the audited client have separate pools; a lock-holding transaction holds one connection
  (see `limit.repository.withLocks`). Watch `app.heartbeat` and the database's connection count during the run.
- *Mostly throttled*: step 2 was skipped.
- *Everything fast, 0 failures, but the numbers differ from last time*: the dataset or the host changed - compare like with like.

## What this does not cover yet

Mixed read and write traffic, several signed-in accounts (one account shares one per-user limit), the public site and the operator console, and a soak over many hours.
They are listed here so nobody reads the 50-user result as more than it is.
