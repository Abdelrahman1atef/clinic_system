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
| Automated suites | *(after the gate)* |
| Walk | *(after the walk)* |
