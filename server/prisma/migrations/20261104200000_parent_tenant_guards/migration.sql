-- Audit C1-08 (production readiness 2026-10-25, 03-security-and-tenancy): the database now refuses a child row that points at a parent of
-- ANOTHER organisation. Until now a foreign key only said "the parent exists", and row-level security checks the child's own
-- organization_id only, so nothing at the database proved that a row of clinic B could not carry the id of a row of clinic A.
--
-- How (the audit allows "composite foreign keys OR a constraint trigger comparing the parent's organisation"): one AFTER ROW trigger per
-- single-column foreign key between two tables that both carry a NOT NULL organization_id. The trigger asks "is there a parent row with that
-- key AND the child's organisation?" and refuses with SQLSTATE 23503 (foreign_key_violation, message parent_tenant_mismatch: ...) if not.
-- Why a trigger and not composite keys: Prisma's drift check (`migrate diff --from-migrations --to-schema-datamodel --exit-code`) compares
-- foreign keys and indexes, a composite key cannot express ON DELETE SET NULL for one column (Prisma has no `SET NULL (col)`), and every
-- relation field of the client would change shape. Triggers are invisible to that diff - like the existing fill triggers and CHECKs.
--
-- Under clinic_app the parent look-up is itself filtered by row-level security, so a foreign parent is simply "not found"; under
-- clinic_bypass / the migration owner (members of clinic_rls_bypass, migration 20261102400000) the explicit organisation comparison refuses it.
--
-- Skipped on purpose (nothing to compare): parents without organization_id (permissions, plans, identities, organizations ...), children whose
-- organization_id may be NULL (leads, platform_audit_logs), multi-column keys (none exist - tests/rls/parent-tenant.test.ts checks).
--
-- ensure_parent_tenant_guards() is idempotent and is meant to be called again by every later migration that adds, renames or drops a foreign key:
-- `SELECT public.ensure_parent_tenant_guards();` (docs/rules.md, migrations). It
--   1. REFUSES to continue when old data already breaks the rule: for each key it counts the rows whose parent belongs to another organisation
--      (the migration owner sees every row through the rls_bypass policy) and raises `parent_tenant_existing_data: <child>.<column> -> <parent>
--      holds N row(s) ...`. The migration then rolls back and deploy.sh stops before the new image starts - a mismatch is a live tenant leak
--      to be investigated, not to be papered over;
--   2. creates (or replaces) the guard of every eligible key;
--   3. drops every `ptg_*` trigger and function whose key is no longer in the catalogue (a dropped or renamed foreign key, a dropped table);
--   and answers (made, dropped).
-- rls-check (node dist/cli/rls-check.js) and tests/rls/parent-tenant.test.ts verify the same catalogue: every eligible key has its guard and no
-- guard is left without its key.
--
-- Rollback: prisma/rollback/20261104200000_parent_tenant_guards.sql (drops the triggers and the functions; no data is touched).

CREATE OR REPLACE FUNCTION public.ensure_parent_tenant_guards() RETURNS TABLE (made integer, dropped integer)
LANGUAGE plpgsql AS $ensure$
DECLARE
  r record;
  s record;
  guard text;
  bad bigint;
  kept text[] := ARRAY[]::text[];
BEGIN
  made := 0;
  dropped := 0;

  FOR r IN
    SELECT c.conname,
           cl.relname  AS child,
           ch.attname  AS child_column,
           pl.relname  AS parent,
           pa.attname  AS parent_column
      FROM pg_constraint c
      JOIN pg_class cl ON cl.oid = c.conrelid
      JOIN pg_namespace cn ON cn.oid = cl.relnamespace AND cn.nspname = 'public'
      JOIN pg_class pl ON pl.oid = c.confrelid
      JOIN pg_namespace pn ON pn.oid = pl.relnamespace AND pn.nspname = 'public'
      JOIN pg_attribute ch ON ch.attrelid = c.conrelid AND ch.attnum = c.conkey[1]
      JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
     WHERE c.contype = 'f'
       AND array_length(c.conkey, 1) = 1
       AND ch.attname <> 'organization_id'
       AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attname = 'organization_id' AND a.attnotnull AND NOT a.attisdropped)
       AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.confrelid AND a.attname = 'organization_id' AND a.attnotnull AND NOT a.attisdropped)
     ORDER BY cl.relname, c.conname
  LOOP
    -- 1. old data: a row whose parent belongs to another organisation is a finding, never silently accepted
    EXECUTE format(
      'SELECT count(*) FROM public.%I c JOIN public.%I p ON p.%I = c.%I WHERE p.organization_id <> c.organization_id',
      r.child, r.parent, r.parent_column, r.child_column
    ) INTO bad;
    IF bad > 0 THEN
      RAISE EXCEPTION 'parent_tenant_existing_data: %.% -> % holds % row(s) whose parent belongs to another organisation (constraint %); investigate and fix the data, then migrate again',
        r.child, r.child_column, r.parent, bad, r.conname
        USING ERRCODE = '23503';
    END IF;

    -- 2. the guard: one name for the function and the trigger; the hash keeps it unique inside the 63-character limit
    guard := 'ptg_' || left(r.child || '_' || r.child_column, 40) || '_' || left(md5(r.child || '.' || r.conname), 8);
    kept := kept || guard;

    EXECUTE format(
      $fn$CREATE OR REPLACE FUNCTION public.%1$I() RETURNS trigger LANGUAGE plpgsql AS $body$
      BEGIN
        IF NEW.%2$I IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.%3$I p WHERE p.%4$I = NEW.%2$I AND p.organization_id = NEW.organization_id
        ) THEN
          RAISE EXCEPTION USING MESSAGE = %5$L, ERRCODE = '23503';
        END IF;
        RETURN NULL;
      END
      $body$$fn$,
      guard, r.child_column, r.parent, r.parent_column,
      'parent_tenant_mismatch: ' || r.child || '.' || r.child_column || ' points at a ' || r.parent || ' row of another organisation (or none)'
    );

    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', guard, r.child);
    EXECUTE format(
      'CREATE TRIGGER %1$I AFTER INSERT OR UPDATE OF %2$I, organization_id ON public.%3$I FOR EACH ROW WHEN (NEW.%2$I IS NOT NULL) EXECUTE FUNCTION public.%1$I()',
      guard, r.child_column, r.child
    );
    made := made + 1;
  END LOOP;

  -- 3. stale guards: their key was dropped or renamed (a dropped parent table would otherwise break every write on the child)
  FOR s IN
    SELECT tg.tgname, cl.relname AS child
      FROM pg_trigger tg
      JOIN pg_class cl ON cl.oid = tg.tgrelid
      JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
     WHERE NOT tg.tgisinternal AND tg.tgname LIKE 'ptg\_%' AND NOT (tg.tgname = ANY (kept))
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', s.tgname, s.child);
    dropped := dropped + 1;
  END LOOP;
  FOR s IN
    SELECT p.proname
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
     WHERE p.proname LIKE 'ptg\_%' AND NOT (p.proname = ANY (kept))
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS public.%I()', s.proname);
  END LOOP;

  RETURN NEXT;
END
$ensure$;

REVOKE ALL ON FUNCTION public.ensure_parent_tenant_guards() FROM PUBLIC;

-- A guard is declared `UPDATE OF <column>` with `WHEN (NEW.<column> ...)`, so it DEPENDS on its foreign-key column: `ALTER TABLE ... DROP COLUMN`
-- of that column fails ("cannot drop column ... because other objects depend on it") until the guard is gone, and CASCADE would drop whatever
-- else hangs on the column. A migration - or a rollback file - that drops a guarded foreign-key column calls this first:
-- `SELECT public.drop_parent_tenant_guards('<table>', '<column>');`. It finds the guard by the column it watches (so it works after the foreign key
-- itself was dropped), drops the trigger and its function, and answers how many it dropped (0 when the table, the column or a guard is not there).
-- A rollback file calls it only when the function exists (`to_regprocedure`): rolling this migration back removes the function, and the older
-- rollbacks run after that need nothing - the guards are gone with it.
CREATE OR REPLACE FUNCTION public.drop_parent_tenant_guards(p_table text, p_column text) RETURNS integer
LANGUAGE plpgsql AS $drop$
DECLARE
  tbl regclass := to_regclass(format('public.%I', p_table));
  col smallint;
  s record;
  n integer := 0;
BEGIN
  IF tbl IS NULL THEN RETURN 0; END IF;
  SELECT a.attnum INTO col FROM pg_attribute a WHERE a.attrelid = tbl AND a.attname = p_column AND NOT a.attisdropped;
  IF col IS NULL THEN RETURN 0; END IF;
  FOR s IN
    SELECT tg.tgname FROM pg_trigger tg
     WHERE tg.tgrelid = tbl AND NOT tg.tgisinternal AND tg.tgname LIKE 'ptg\_%' AND col = ANY (tg.tgattr::smallint[])
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', s.tgname, p_table);
    EXECUTE format('DROP FUNCTION IF EXISTS public.%I()', s.tgname);
    n := n + 1;
  END LOOP;
  RETURN n;
END
$drop$;

REVOKE ALL ON FUNCTION public.drop_parent_tenant_guards(text, text) FROM PUBLIC;

SELECT public.ensure_parent_tenant_guards();
