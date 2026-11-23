# Dev stage on Render + Vercel (free plans)

Owner request 2026-11-23: a free, internet-reachable copy for testing. **Test data only — never real patients** (hosting
decision D3 is still open; see `hosting.md`). Production stays `deployment.md` (Docker Compose on one server).

| Piece | Where | File |
|---|---|---|
| API + Postgres 16 + Redis (Key Value) | Render, region Frankfurt, free plan | `render.yaml` (Blueprint) |
| Clinic app, operator console, public site | Vercel, three projects (Root Directory `client`, `admin`, `landing`) | `client/vercel.json`, `admin/vercel.json`, `landing/vercel.json` |
| Secrets for this stack | this machine only (gitignored) | `deploy/.env.render` |

The sign-in cookie is `SameSite=Strict` and the API checks the request's `Origin`, so the browser must see the app and the
API on one address: each Vercel project forwards `/api/*` (landing: `/api/public/*`) to the Render service. Change the
Render address in the three `vercel.json` files if the service is not `https://clinic-api-clbo.onrender.com`.

## Current mode (owner 2026-11-24): development

`render.yaml` runs the API with `NODE_ENV=development`, `APP_ENV=development`, `MFA_ENFORCE_PRIVILEGED=false` and the
database owner's internal connection (filled by Render) for all three database URLs: no master-key file, no pasted
passwords, but no row-level separation between clinics (the owner bypasses it). One-click sign-in stays off. Steps 2
and 6 below apply only when switching back to `NODE_ENV=production` + `APP_ENV=staging`.

## Free-plan limits

- The API sleeps after 15 minutes without traffic: background jobs (reminders, campaigns, billing, e-invoicing) stop and
  the first request takes up to a minute.
- 512 MB of memory (`NODE_OPTIONS=--max-old-space-size=320`).
- Uploaded files are on a disk wiped at every restart or deploy (`STORAGE_DRIVER=local`).
- The free Postgres expires 30 days after it is created. The free Key Value keeps nothing across a restart (everyone
  signs in again).
- No shell on a free service: roles, migrations and the demo clinic run from a developer machine against the external
  addresses (step 4). Every schema change needs step 4's migration command again before the new API is deployed.
- `APP_ENV=staging` with `NODE_ENV=production`: backup, seller-detail and secret-strength refusals are off; developer
  switches (quick login, dev clock) stay refused and Owners/Admins still need a second factor.

## Steps

1. **Render**: sign in with GitHub → *New* → *Blueprint* → this repository, branch `master`. Leave the prompted values
   empty for now. It creates `clinic-db`, `clinic-redis` and `clinic-api`.
2. **Secret file**: `clinic-api` → *Environment* → *Secret Files* → `platform-master-key.json` with the JSON from
   `deploy/.env.render` (`PLATFORM_MASTER_KEY_JSON`).
3. **External addresses**: copy the database's and the Key Value's *External* connection strings into
   `RENDER_DB_EXTERNAL_URL` / `RENDER_REDIS_EXTERNAL_URL` in `deploy/.env.render`.
4. **Roles, migrations, demo clinic** (from `server/`, with the values of `deploy/.env.render`):
   `DATABASE_MIGRATION_URL=<db external> DB_APP_PASSWORD=… DB_BYPASS_PASSWORD=… npx tsx src/cli/db-roles.ts`, then
   `DATABASE_URL=<db external> DATABASE_MIGRATION_URL=<db external> npx prisma migrate deploy`, then `db-roles` again; the
   demo clinic: `npx tsx src/cli/demo-clinic.ts` with `NODE_ENV=production APP_ENV=staging`, `DATABASE_URL` /
   `DATABASE_BYPASS_URL` as `clinic_app` / `clinic_bypass` on the external host, `REDIS_URL=<redis external>`,
   `DEMO_PASSWORD`. Check with `npx tsx src/cli/rls-check.ts`.
5. **Vercel**: three projects from this repository, Root Directory `client`, `admin`, `landing` (the `vercel.json` in each
   sets install, build and output). Landing environment: `PUBLIC_API_URL=https://clinic-api-clbo.onrender.com`,
   `PUBLIC_API_SAME_ORIGIN=true`, `PUBLIC_SITE_URL` / `PUBLIC_APP_URL` = the landing / clinic-app Vercel addresses.
   Clinic app: `VITE_PUBLIC_SITE_URL` = the landing address.
6. **API environment** (`clinic-api` → *Environment*): `DATABASE_URL` / `DATABASE_MIGRATION_URL` =
   `postgresql://clinic_app:<DB_APP_PASSWORD>@<internal host>/clinic_system?schema=public`, `DATABASE_BYPASS_URL` the
   same with `clinic_bypass`, `CLIENT_URL` / `ADMIN_URL` / `PUBLIC_SITE_URL` = the three Vercel addresses,
   `PLATFORM_ALLOWED_IPS` from `deploy/.env.render`. Then *Manual Deploy*.
7. **Check**: `https://clinic-api-clbo.onrender.com/health/ready`, then sign in on the clinic app with a demo account.

Deploys are by hand (`autoDeployTrigger: off`) to save free build minutes; Vercel builds on every push to `master`.
