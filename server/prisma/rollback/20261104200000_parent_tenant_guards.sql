-- Rollback of 20261104200000_parent_tenant_guards (audit C1-08): drops every parent-tenant guard trigger and function. No data is touched;
-- the single-column foreign keys stay as they were. Safe at any time (the guards only ever refuse writes).
--
-- Before relying on the guards, or to see whether old data already holds a child under another clinic's parent, run this per table
-- (as the migration owner, so row-level security does not hide rows); a non-empty result is a finding, not a reason to roll back:
--   SELECT c.id FROM <child> c JOIN <parent> p ON p.<parent_key> = c.<child_column> WHERE p.organization_id <> c.organization_id;

DO $rollback$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT tg.tgname, cl.relname AS child
      FROM pg_trigger tg
      JOIN pg_class cl ON cl.oid = tg.tgrelid
      JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
     WHERE NOT tg.tgisinternal AND tg.tgname LIKE 'ptg\_%'
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t.tgname, t.child);
  END LOOP;

  FOR t IN
    SELECT p.proname
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
     WHERE p.proname LIKE 'ptg\_%'
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS public.%I()', t.proname);
  END LOOP;
END
$rollback$;

DROP FUNCTION IF EXISTS public.ensure_parent_tenant_guards();
DROP FUNCTION IF EXISTS public.drop_parent_tenant_guards(text, text);
