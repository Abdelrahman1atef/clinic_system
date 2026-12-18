-- 079: the store role's privileges, granted where the tables are rather than only where they already exist.
--
-- `db:roles` runs before the migrations in the documented order, and its grant for these two tables is wrapped in
-- `IF to_regclass('public.<table>') IS NOT NULL` - written so the CLI could run against a database at any stage. On a fresh
-- install in that order both tables are created *after* the grant is considered, so `app_session_store` held no privilege
-- at all: `hitWindow` threw `permission denied for table rate_limit_windows` on every call, the session store could not
-- read its own table, and a worker with a limiter failed every job it takes without naming the reason.
--
-- **The role is created here too, when it is absent.** Granting to a role that does not exist fails, and a bare
-- `prisma migrate deploy` - the harness, the `migrations` job, any container that migrates before it provisions roles -
-- has no role yet. `db:roles` remains the thing that gives it a password and its attributes; a `NOLOGIN` role cannot
-- connect, so creating it here opens nothing. Both orders therefore work: roles-then-migrate (the installer) and
-- migrate-then-roles (the harness and the `migrations` job).
DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_session_store') THEN CREATE ROLE app_session_store NOLOGIN; END IF; END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "auth_sessions" TO app_session_store;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "rate_limit_windows" TO app_session_store;
