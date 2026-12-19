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

-- **`FOR ROLE` is the whole point of these three blocks, and leaving it out was a real hole.** Without it the defaults register for the role that runs
-- this migration (the owner), and today's queue connects as `clinic_app` or `clinic_bypass` (`shared/queue.pg.ts` uses `DATABASE_BYPASS_URL ??
-- DATABASE_URL`), so pg-boss builds its tables as **that** role - and `app_queue` would have been granted nothing on the tables that appear after this
-- migration. Only the upgrade path (tables already there, granted by the `ON ALL TABLES` above) would have worked, which is exactly the case a fresh
-- clinic install is not. Each of the two connecting roles therefore gets its own default entry, and the owner keeps one for the installer step that will
-- create the schema's objects as the owner (#279 part 2).
-- **Each block guards the role *and* the schema.** `20261219030000_queue_schema` creates `pgboss` and runs before this file, so today the schema is
-- always there - but that is an ordering argument, and an ordering argument is a comment away from being false: a reorder, a squash or a renumber makes
-- it silently untrue. The `EXISTS` on `pg_namespace` is the same one `db-roles.ts:168` carries, for the same reason - `ALTER DEFAULT PRIVILEGES ...
-- IN SCHEMA pgboss` fails outright when `pgboss` is absent, and the migration must not be the thing that turns a reorder into a failed deploy. So the
-- ordering above is true and no longer load-bearing.
DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_app') AND EXISTS (SELECT FROM pg_namespace WHERE nspname = 'pgboss') THEN EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE clinic_app IN SCHEMA pgboss GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_queue'; EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE clinic_app IN SCHEMA pgboss GRANT USAGE, SELECT ON SEQUENCES TO app_queue'; EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE clinic_app IN SCHEMA pgboss GRANT EXECUTE ON FUNCTIONS TO app_queue'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_bypass') AND EXISTS (SELECT FROM pg_namespace WHERE nspname = 'pgboss') THEN EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE clinic_bypass IN SCHEMA pgboss GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_queue'; EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE clinic_bypass IN SCHEMA pgboss GRANT USAGE, SELECT ON SEQUENCES TO app_queue'; EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE clinic_bypass IN SCHEMA pgboss GRANT EXECUTE ON FUNCTIONS TO app_queue'; END IF; END $$;

-- The owner's own entry: the installer step that creates the schema's objects as the owner (#279 part 2) relies on this one. Guarded and dynamic like
-- the two above - the three statements name the schema, so a database without it must skip them rather than fail.
DO $$ BEGIN IF EXISTS (SELECT FROM pg_namespace WHERE nspname = 'pgboss') THEN EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_queue'; EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT USAGE, SELECT ON SEQUENCES TO app_queue'; EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT EXECUTE ON FUNCTIONS TO app_queue'; END IF; END $$;
