-- 079 (#269, #288): the schema the database queue works in, created and granted here rather than at the first process's boot.
--
-- `shared/queue.pg.ts` constructs pg-boss with `schema: 'pgboss'` and awaits `start()`, which creates that schema and its tables **as the role that
-- connects** - and `client()` connects with `DATABASE_BYPASS_URL ?? DATABASE_URL`, so in an installation that is `clinic_bypass` or `clinic_app`,
-- never the owner. Nothing created the schema: no migration named it, `db:roles` never mentioned it. On a fresh install with `QUEUE_DRIVER=postgres`
-- the first process therefore died at boot with `permission denied for schema pgboss` and `/health/ready` answered 503 for as long as the container
-- lived. It went unseen until the `e2e` job ran the local profile against the real roles (#288), because the `queue-driver` job connected as the owner.
--
-- Three things are needed, and each was measured against PostgreSQL 16 with the pg-boss version in the lockfile:
--
-- 1. **The schema exists before the first process starts**, with `USAGE, CREATE` for both runtime roles. `CREATE` on the schema is what pg-boss needs
--    to build its tables, enum, functions and sequences inside it - it creates them as whoever runs it and owns them afterwards.
-- 2. **The driver constructs pg-boss with `createSchema: false`** (`shared/queue.pg.ts`). `start()` runs `CREATE SCHEMA IF NOT EXISTS pgboss` before
--    anything else, and that statement is checked against `CREATE` on the *database* before the `IF NOT EXISTS` short circuit - so it is refused
--    (`permission denied for database`) even when the schema is there and granted. Granting a runtime role `CREATE` on the database instead would let
--    it make any schema it likes, which is the privilege this project spends its migrations keeping away from it.
-- 3. **Either role can use what the other created.** Which of the two installs the schema's objects first depends on how the process is configured,
--    and the second one then finds tables it does not own (`permission denied for table version`). The default privileges below make the two roles
--    interchangeable, in both orders, without a third role.
--
-- **#279 is the end state this is not yet:** a dedicated `app_queue` role with DML on `pgboss.*` and nothing else, which would make one role the owner
-- of the schema's objects instead of two roles sharing them - and would let this file drop the default privileges. Until then the queue connects as
-- the bypass role, which is also why `tests/architecture/bypass-allowlist.ts` names this driver.
--
-- The roles are created here when they are absent, for the reason `20261218233000_store_role_grants` creates the store role: the `migrations` job and
-- any bare `prisma migrate deploy` run the migrations with no roles at all, and a grant to a role that does not exist fails the migration. `db:roles`
-- remains what gives them `LOGIN`, their passwords and their attributes - a `NOLOGIN` role connects to nothing, so this opens no door.
DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_app') THEN CREATE ROLE clinic_app NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_bypass') THEN CREATE ROLE clinic_bypass NOLOGIN; END IF; END $$;

-- **The migration owner has to be a member of both roles, or the default privileges below cannot be set at all.** `deployment.md` promises an operator a
-- `CREATEROLE`/`CREATEDB` non-superuser owner, and on PostgreSQL 16 that owner holds `ADMIN` on the roles it creates **without inheritance**
-- (`pg_has_role(owner, 'clinic_app', 'MEMBER')` is true, `inherit_option` false) - and `ALTER DEFAULT PRIVILEGES FOR ROLE clinic_app` is then refused with
-- `permission denied to change default privileges`, on the first of the eight, so `migrate deploy` stops. Measured on 16.2 with an owner created exactly
-- as `tests/rls/managed-owner.test.ts` creates one. A plain `GRANT … TO CURRENT_USER` gives the owner what the statement needs and is a no-op
-- (`NOTICE: already been granted`) when it already holds it; `WITH INHERIT FALSE` is PostgreSQL 16 syntax and the CI services are 15, so the plain form is
-- the one that works on both.
GRANT clinic_app, clinic_bypass TO CURRENT_USER;

CREATE SCHEMA IF NOT EXISTS pgboss;
REVOKE ALL ON SCHEMA pgboss FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA pgboss TO clinic_app, clinic_bypass;

-- Objects pg-boss creates belong to whichever role started first, so each role is granted on what the other one makes. `IN SCHEMA pgboss` is the whole
-- of the scope: nothing here reaches a clinic table, and the rule that no `SECURITY DEFINER` function in `public` is executable by a runtime role
-- (`tests/architecture/function-grants.test.ts`, `store-role.test.ts`) is untouched.
ALTER DEFAULT PRIVILEGES FOR ROLE clinic_app IN SCHEMA pgboss GRANT ALL ON TABLES TO clinic_bypass;
ALTER DEFAULT PRIVILEGES FOR ROLE clinic_app IN SCHEMA pgboss GRANT ALL ON SEQUENCES TO clinic_bypass;
ALTER DEFAULT PRIVILEGES FOR ROLE clinic_app IN SCHEMA pgboss GRANT ALL ON FUNCTIONS TO clinic_bypass;
ALTER DEFAULT PRIVILEGES FOR ROLE clinic_app IN SCHEMA pgboss GRANT ALL ON TYPES TO clinic_bypass;
ALTER DEFAULT PRIVILEGES FOR ROLE clinic_bypass IN SCHEMA pgboss GRANT ALL ON TABLES TO clinic_app;
ALTER DEFAULT PRIVILEGES FOR ROLE clinic_bypass IN SCHEMA pgboss GRANT ALL ON SEQUENCES TO clinic_app;
ALTER DEFAULT PRIVILEGES FOR ROLE clinic_bypass IN SCHEMA pgboss GRANT ALL ON FUNCTIONS TO clinic_app;
ALTER DEFAULT PRIVILEGES FOR ROLE clinic_bypass IN SCHEMA pgboss GRANT ALL ON TYPES TO clinic_app;

-- Default privileges apply to what is created from here on, and a database that already has the queue - one where the owner ran the driver, or where an
-- earlier version of this migration provisioned nothing - holds objects the roles cannot touch: measured here as `permission denied for table version`
-- from `Contractor.schemaVersion`, on the first `start()` as `clinic_bypass`. These three are no-ops on a fresh schema and repair that one, which is the
-- same "granted where the objects are, and again for the ones that already exist" rule the rest of the migrations follow.
GRANT ALL ON ALL TABLES IN SCHEMA pgboss TO clinic_app, clinic_bypass;
GRANT ALL ON ALL SEQUENCES IN SCHEMA pgboss TO clinic_app, clinic_bypass;
GRANT ALL ON ALL ROUTINES IN SCHEMA pgboss TO clinic_app, clinic_bypass;
