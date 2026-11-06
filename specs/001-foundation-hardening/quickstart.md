# Quickstart: Validating Foundation Hardening

Runnable checks that prove the feature end-to-end. Each block names the spec success criterion it
proves. Run from the repository root on Windows PowerShell unless stated.

## Prerequisites

```powershell
docker compose up -d                       # postgres:15 (host port 5433; was 5432 - amended 2026-11-06, DOC-02, docker-compose.yml:12) + redis:7 (6379)
cd server; npm ci; cd ..\client; npm ci; cd ..
Copy-Item server\.env.example server\.env  # then fill DATABASE_URL, JWT_SECRET
Copy-Item client\.env.example client\.env  # VITE_API_URL=http://localhost:5000/api/v1
```

> **Amended 2026-11-06 (DOC-02):** Since 028 the runtime `DATABASE_URL` in `server/.env.example` uses the `clinic_app` role and migrations use `DATABASE_MIGRATION_URL` (the database owner); run `npm run db:roles` (server/package.json) once to create the roles. `server/.env.test` also points at port 5433 (the host port in `docker-compose.yml:12`).

## 1. Recorded database history (SC-001, User Story 1)

**Fresh database**
```powershell
cd server
$env:DATABASE_URL = "postgresql://postgres:mysecretpassword@localhost:5433/clinic_system_fresh"
$env:DATABASE_MIGRATION_URL = $env:DATABASE_URL   # amended 2026-11-06, DOC-02: schema.prisma:9 `directUrl` needs it since 028
npx prisma migrate deploy        # expect: 2 migrations applied (0_init, *_typed_enums) - today every directory of server/prisma/migrations (95)
npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma
# expect: "No difference detected."
```

**Existing development database (created earlier with `db push`)**
```powershell
$env:DATABASE_URL = "<your existing clinic_system URL>"
npm run prisma:baseline          # migrate resolve --applied 0_init  → recorded, nothing altered
npx prisma migrate deploy        # applies only *_typed_enums; existing patients/users intact
npm run seed                     # idempotent: re-running changes nothing
```

**Negative**: `npm run prisma:push` → script no longer exists (FR-004).

## 2. Typed enum guard (SC-010, edge case "unexpected status values")

On a scratch DB before applying `*_typed_enums`:
```sql
UPDATE "Patient" SET gender = 'Male' WHERE id = (SELECT id FROM "Patient" LIMIT 1);
```
`npx prisma migrate deploy` → fails with `P3018` / `P0001` and the message
`Invalid Patient.gender values (allowed: male, female, other): <id>='Male'`; the column is still `text`.
Fix the value (`'male'`), then tell Prisma the failed attempt is rolled back and redeploy:
`npx prisma migrate resolve --rolled-back 20260920100000_typed_enums; npx prisma migrate deploy` → succeeds,
rows keep their values. Afterwards `INSERT … gender = 'unknown'` → rejected by the database.
(Verified 2026-09-20 on a scratch database.)

> This guard is a **manual gate** (one-off migration); the automated suite (`tests/modules/enums.test.ts`)
> covers only post-migration rejection. Branch `code` uniqueness per organisation is likewise enforced
> in the service (409) but not yet by a DB constraint — feature 005 adds `@@unique([organization_id, code])`.

## 3. Uniform envelope & access control (SC-002, SC-003, User Story 2)

Start the API: `cd server; npm run dev`. Then (PowerShell `curl` = `Invoke-WebRequest`; use `curl.exe`):

```powershell
# validation, Arabic
curl.exe -s -X POST http://localhost:5000/api/v1/auth/login -H "Content-Type: application/json" -H "Accept-Language: ar" -d "{}"
# → 400 {"status":"error","message":"<Arabic>","error":[{"field":"email",...},{"field":"password",...}]}

# no credentials
curl.exe -s http://localhost:5000/api/v1/patients -H "Accept-Language: en"
# → 401 {"status":"error","message":"Authentication required"}

# organisation creation disabled for everyone (Q2)
$token = (curl.exe -s -X POST http://localhost:5000/api/v1/auth/login -H "Content-Type: application/json" -d '{"email":"admin@clinic.com","password":"password123"}' | ConvertFrom-Json).data.token
curl.exe -s -X POST http://localhost:5000/api/v1/organizations -H "Authorization: Bearer $token" -H "Content-Type: application/json" -d '{"name":"X"}'
# → 403 {"status":"error","message":"Insufficient permissions"}

# unknown route and health
curl.exe -s http://localhost:5000/api/v1/nope          # → 404 envelope
curl.exe -s http://localhost:5000/health               # → 200 {"status":"success","data":{"status":"ok",...}}

# production mode hides internals
$env:NODE_ENV = "production"; npm run build; npm start   # trigger any 500 → no "error" key in body
```

Automated equivalent: `npm test` (server) runs every existing endpoint in the four modes.

## 4. Test harness (SC-004, User Story 3)

```powershell
cd server;  npm test          # Jest, --runInBand, uses .env.test → clinic_system_test; all green
cd ..\client; npm test        # Vitest; all green
```
Expect ≥1 suite each for auth, organization, branch, user, role, patient, architecture, locales
(server) and ui/Input, ui/Select, ui/Button, pages/Login, pages/AddPatient, locales, design-system
(client). Combined wall-clock < 3 min. Development DB row counts unchanged before/after.

**Isolation negative**: set `DATABASE_URL` in `.env.test` to the dev database name → `npm test`
refuses to start ("DATABASE_URL must point to a *_test database").

**Regression negative**: comment out `body('phone')…` in `patient.validator.ts` → the patient suite
fails naming the missing phone rule.

## 5. Arabic parity (SC-005, User Story 4)

- `npm test` in both workspaces includes the parity test; delete any `ar` key → the test fails
  naming the key.
- Manual: `cd client; npm run dev`, switch to العربية, submit an empty patient form → each field
  message and the summary banner are Arabic; throw an error in a component (temporarily) → recovery
  screen text and button are Arabic.

## 6. Design-system compliance (SC-006, User Story 5)

- `client/npm test` → `design-system.test.ts` passes (0 raw tags in `pages/`, `layout/`,
  `components/*.tsx`). Add a raw `<button>` to any page → the test fails naming the file.
- Manual: Add Patient → gender `Select` shows Arabic options right-aligned; leaving a required field
  empty shows the same localised message on every form.

## 7. Configuration & deployability (SC-007, SC-008, User Story 6)

```powershell
cd client
$env:VITE_API_URL = "https://api.example.test/api/v1"; npm run build
Select-String -Path dist\assets\*.js -Pattern "api.example.test" | Select-Object -First 1   # present
Select-String -Path dist\assets\*.js -Pattern "localhost:5000"                              # absent

cd ..\server
Remove-Item -Recurse -Force node_modules; npm ci --omit=dev; npm run build; npm start   # starts; GET /health OK
npm ci                                                                                    # restore dev deps
```

Layering: `npm test` → `architecture/layering.test.ts` passes; add `import prisma from
'../../config/db'` to any `*.service.ts` → fails naming the file.

## 8. Regression smoke (SC-009)

Sign in as `admin@clinic.com` → dashboard; register a patient; search; open profile; edit; deactivate;
Admin → Users: create a user (weak password rejected inline, strong accepted); Admin → Organization:
edit name and save. All succeed with the same `data` shapes as before.

## 9. Close-out

- Tick the covered `phases.md` items; remove retired entries from the constitution's *Known drift*
  list (PATCH bump → 1.0.1).
- `git push`, open PR `001-foundation-hardening → master`.
