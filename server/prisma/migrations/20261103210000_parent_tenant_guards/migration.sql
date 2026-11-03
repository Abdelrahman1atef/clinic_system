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
-- clinic_bypass / the migration owner the explicit organisation comparison is what refuses it.
--
-- Skipped on purpose (nothing to compare): parents without organization_id (permissions, plans, identities, organizations ...), children whose
-- organization_id may be NULL (leads, platform_audit_logs), multi-column keys (none exist - tests/rls/parent-tenant.test.ts checks).
--
-- ensure_parent_tenant_guards() is idempotent and is meant to be called again by any later migration that adds a foreign key:
-- `SELECT public.ensure_parent_tenant_guards();` - the catalogue test in tests/rls/parent-tenant.test.ts fails for a foreign key without a guard.
-- Existing rows are not rewritten or validated (a check of old data: docs/operations/ - see the query in the rollback file's header).
--
-- Rollback: prisma/rollback/20261103210000_parent_tenant_guards.sql (drops the triggers and the functions; no data is touched).

CREATE OR REPLACE FUNCTION public.ensure_parent_tenant_guards() RETURNS integer
LANGUAGE plpgsql AS $ensure$
DECLARE
  r record;
  guard text;
  made integer := 0;
BEGIN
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
    -- one name for the function and the trigger; the hash keeps it unique inside the 63-character limit
    guard := 'ptg_' || left(r.child || '_' || r.child_column, 40) || '_' || left(md5(r.conname), 8);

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
  RETURN made;
END
$ensure$;

REVOKE ALL ON FUNCTION public.ensure_parent_tenant_guards() FROM PUBLIC;

SELECT public.ensure_parent_tenant_guards();
