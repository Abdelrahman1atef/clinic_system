-- 079 (#279): the queue's own role, and the grants that make it narrow by privilege rather than by a test.
--
-- `shared/queue.pg.ts` connects with `DATABASE_BYPASS_URL ?? DATABASE_URL` because the queue is cross-tenant by nature, and what keeps it honest today is
-- `tests/architecture/queue-statement-source.test.ts` - a sentence about the driver, not a grant. `app_queue` is the grant: DML on `pgboss.*`, `USAGE` on
-- that schema, no `CREATE` in it, and nothing in `public` at all. A compromised queue connection can read job rows; it cannot read a clinic table.
--
-- The role is created here when it is absent, for the reason the store role's migration does it: a bare `prisma migrate deploy` (the harness, the
-- `migrations` job) has no roles yet, and a grant to a missing role fails the migration. `db:roles` gives it `LOGIN` and its password; a `NOLOGIN` role
-- connects to nothing, so creating it here opens no door, and both orders work.
--
-- The grants are on **existing** objects and on **default privileges**. The first covers an upgrade, where pg-boss has already built its tables; the second
-- covers a fresh install, where the installer creates them after this migration has run - `ALTER DEFAULT PRIVILEGES` here is for the role that runs the
-- migrations, which is the owner the installer's queue-schema step also uses.
DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_queue') THEN CREATE ROLE app_queue NOLOGIN; END IF; END $$;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_namespace WHERE nspname = 'pgboss') THEN
    GRANT USAGE ON SCHEMA pgboss TO app_queue;
    -- The queue never creates anything: pg-boss's objects are created by the installer as the owner.
    REVOKE CREATE ON SCHEMA pgboss FROM app_queue;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO app_queue;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO app_queue;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO app_queue;
  END IF;
END $$;

ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_queue;
ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT USAGE, SELECT ON SEQUENCES TO app_queue;
ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT EXECUTE ON FUNCTIONS TO app_queue;
