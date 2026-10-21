# Quickstart: Tenant Data Lifecycle and Domains (034)

## Run

```powershell
docker compose up -d
cd server; npm run prisma:deploy; npm run dev      # TENANT_SUBDOMAINS=true, APP_BASE_DOMAIN=localhost for <slug>.localhost
cd client; npm run dev                             # http://localhost:5173 and http://<slug>.localhost:5173
cd admin;  npm run dev                             # console :5174
node dist/cli/lifecycle-tick.js --at <ISO>          # one daily lifecycle run (deletions, reminders, cleanup, checks)
```

## Scenarios

1. **Export (Owner)** — *Administration → Clinic data → Export everything*; the status moves to *Ready*; the bell and
   e-mail say so; *Download* gives `clinic-<slug>-<date>.tar.gz` with `data/`, `csv/`, `files/`, `manifest.json`,
   `README.txt`; counts match the clinic.
2. **Export (console)** — tenant page → *Data* → *Request export* (code) → the clinic's Owner is notified; the console
   shows status and size, no download.
3. **Deletion** — cancel a clinic; *Data* → *Schedule deletion* (earliest date shown) → the Owner signs in, opens
   *Clinic data*, types the address name, confirms the copy → `lifecycle-tick --at <date>` → the clinic shows
   *Deleted*; no sign-in works; audit history readable; files gone.
4. **Data requests** — *Administration → Data requests → New* (erasure for a patient) → due date in 30 days → *Extend*
   with a reason → *Refuse — medical-record retention*.
5. **Address** — *Administration → Address and domains* → change the address name → `http://<new>.localhost:5173` shows
   the clinic's name and logo; the old name redirects; sign in there as another clinic's member → handed over to your
   own clinic's address, signed in.
6. **Custom domain** — on a plan with custom domains: add a domain, see the TXT record, verify (a test resolver in
   development), the internal TLS check answers 200 for it and 404 for an unknown host.
7. **Restore drill** — console *Health* → *Record restore drill* → the last drill shows; older than 90 days → warning.

## Recorded results

| Check | Result |
|---|---|
| Automated suites | 2026-10-21, after merging master (project audit, MVP v1.29) into 034, on the session's own test database: **server** — all 431 test files pass (about 7,300 tests; 10 conditional skips: S3/MinIO and an opt-in segmentation check), run in chunks with a recycled worker on this low-memory machine; one flaky timing failure (dental-depth finding rules) passed on rerun. **Client** 273 files / 2,707 tests (1 existing skip), **console** 30 / 247, **kit** 30 / 210. Typecheck and lint clean (advisory warnings only), server / client (bundle 258.4 of 267 KB) / console builds, migration safety OK, `prisma migrate diff` no drift. Fixed on the way: request events' organisation link declared in the schema (drift), permission labels for the new resources, Data requests filter ids, three test expectations (deleted status, tenant-lifecycle queue, Admin grant count). |
| Walk | 2026-10-21, `scratchpad/034/walk034.mjs` (own database and Redis DB 9; API 5157, app 5297, console 5298; `<slug>.localhost` addresses): **22 / 22** — export → ready → single-use download (gzip); data request recorded, extended, refused, erasure retention note; address change, branded sign-in on the clinic address, former name redirects, unknown address neutral page; hand-over from another clinic's address with no cookie left there; deletion confirmed by the Owner and run by `lifecycle-tick` (clinic `deleted`, audit history kept); tls-ask 200 / 404 / 404 / 403; console Data tab (Owner export without download, deleted clinic); Data requests in Arabic (rtl); no page errors. **Found and fixed**: the console Data tab answered 500 once an export was ready (BigInt size) — regression test added. Custom-domain verification and the restore drill are covered by the server suites (`tests/domains`, `tests/platform/data-lifecycle`), not by the walk (no DNS in the walk). |
