# Server tests

Jest + ts-jest + Supertest against a **dedicated PostgreSQL database** (`clinic_system_test`).

## Running

```powershell
docker compose up -d          # from the repo root: postgres + redis
cd server
npm test                      # all suites, serially (--runInBand)
npm run test:watch
npx jest tests/modules/patient.test.ts          # one suite
npx jest -t "refuses anonymous"                 # by test name
```

## How the database is handled

- `tests/setup/env.ts` loads `server/.env.test` and **refuses to run** unless `DATABASE_URL` points at a
  database whose name ends in `_test` — the development database is never touched (FR-024).
- `tests/setup/global-setup.ts` runs once per `npm test`: creates `clinic_system_test` if missing,
  applies the recorded migration history (`prisma migrate deploy`) and truncates every table.
- Suites call `resetDb()` (`tests/setup/db.ts`) in `beforeAll`, then `seedOrgBranchAdmin()` and
  `loginAs(app)` (`tests/setup/auth.ts`) to obtain a bearer token.
- Suites run serially, so state never leaks between files.

## Layout

| Folder | Purpose |
|---|---|
| `architecture/` | Rules enforced by scanning `src/`: envelope-only responses, layering, migration history, auth matrix over every registered route, no English literals in validators |
| `middleware/` | Error handler behaviour per `NODE_ENV`, JSON parse errors, 404 fallback |
| `modules/` | One suite per module (`auth`, `organization`, `branch`, `user`, `role`, `patient`) + `enums` (DB-level typed values) |
| `locales/` | `en` ⇄ `ar` key parity for the server catalogues |
| `config/` | Environment validation (`JWT_SECRET` mandatory) |
| `setup/` | Harness: env guard, global setup, DB reset, seed/login helpers, static catalogue lookup (`i18n.ts`) |

Message assertions use `tests/setup/i18n.ts` (`msg('errors.unauthorized', 'ar')`) so tests compare
against the real catalogue strings instead of hard-coding them.

## Redis

`tests/audit/*` (and the shared `resetDb`/`disconnectDb` helpers) use the BullMQ audit queue on the Redis from
`docker compose` (`REDIS_HOST`/`REDIS_PORT` in `.env.test`). The queue is named `audit-test`, drained on every
`resetDb()` and closed in `disconnectDb()`, so suites never leak connections or jobs into development.
