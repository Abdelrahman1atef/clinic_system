# Quickstart — 004 audit-log

```powershell
docker compose up -d                 # Redis is now required at runtime (queue) — not only pinged
cd server; npm install               # bullmq, winston
npm run prisma:deploy                # audit_logs + trigger
npm test                             # tests/audit/* need Redis on 6379
cd ..\client; npm test
```

## Manual walk-through

1. Sign in as owner, edit a patient's phone, open *Admin → Audit log*: the newest row is `Update · Patient` by you; expand *Details* → `phone: before → after`.
2. Filter action = *Login*: your sign-in appears with IP and browser.
3. Sign in as a receptionist: no *Audit log* item in the sidebar; `GET /api/v1/audit-logs` with their token → 403.
4. `psql`: `UPDATE audit_logs SET action='read';` → ERROR audit logs are immutable.
5. Stop Redis (`docker stop clinic_redis`), edit a patient: the change is still recorded (direct write) and the server log shows a warning; start Redis again.
   > **Amended 2026-11-06 (DOC-02):** This step no longer works as written. With Redis down `authenticate` fails closed - it answers 503 `errors.service_unavailable` (`server/src/middleware/auth.middleware.ts:83`, comment at line 47) - so the edit is refused and nothing is written. The direct-write fallback (`modules/audit/audit.service.ts:135-143`) only runs when the queue `add` fails after the request was authenticated; do not rely on this walk-through step.
6. Switch to Arabic: filters, action badges, entity names and the diff table are in Arabic.
