-- 079: the store role's privileges, granted where the tables are rather than only where they already exist.
--
-- `db:roles` runs before the migrations in the documented order, and its grant for these two tables is wrapped in
-- `IF to_regclass('public.<table>') IS NOT NULL` - written so the CLI could run against a database at any stage. On a fresh
-- install in that order both tables are created *after* the grant is considered, so `app_session_store` held no privilege
-- at all: `hitWindow` threw `permission denied for table rate_limit_windows` on every call, the session store could not
-- read its own table, and a worker with a limiter failed sixty jobs without naming the reason.
--
-- The grant belongs next to the table it is about, and it is idempotent, so a re-run, an upgrade and the CLI's own grant
-- all end in the same place. The CLI keeps its conditional grant for the case where the tables already exist.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "auth_sessions" TO app_session_store;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "rate_limit_windows" TO app_session_store;
