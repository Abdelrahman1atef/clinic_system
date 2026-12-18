-- 079: `EXECUTE` on the runtime functions, granted where the functions are rather than only where they already exist.
--
-- `db:roles` grants `EXECUTE` on the functions that exist when it runs, and the migrations that create the rest run *after* it in the
-- documented order. On a fresh install in that order `clinic_app` therefore could not execute `accounting_tenant_is_being_deleted` -
-- a function the application calls in its own SQL - and every guarded write failed with `permission denied for function`.
--
-- The rule is the one `db:roles` applies, moved to where the functions are: every function that is **not** `SECURITY DEFINER`, plus
-- every trigger function (its `EXECUTE` is checked against the role running the DML, so the runtime roles need it on every function
-- attached to a trigger). A `SECURITY DEFINER` function that is not a trigger is deliberately left out - it runs as its owner, and
-- `tests/architecture/*` asserts none of them is executable by a runtime role.
--
-- **No `ALTER DEFAULT PRIVILEGES`.** It would grant `EXECUTE` on every function a later migration creates, `SECURITY DEFINER` ones
-- included, and the architecture case only appears to catch that because it re-provisions before asserting - it measures the
-- provisioning, not the schema a fresh install ends in. Every migration from here on grants `EXECUTE` on the functions it creates, in
-- the same file, and `tests/architecture/function-grants.test.ts` refuses one that does not; this file repairs the 55 that predate it.
DO $$
DECLARE
  f record;
  grantees text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO grantees
    FROM pg_roles WHERE rolname IN ('clinic_app', 'clinic_bypass');
  IF grantees IS NULL THEN
    RAISE NOTICE 'no runtime roles yet; skipping EXECUTE grants';
    RETURN;
  END IF;
  FOR f IN
    SELECT p.oid::regprocedure AS signature
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND (NOT p.prosecdef OR EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgfoid = p.oid))
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s', f.signature, grantees);
  END LOOP;
END $$;
