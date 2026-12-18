-- rollback-safe: replaces one function body; no data or schema shape changes, and the previous definition can be restored by re-running the earlier migration.
--
-- #247: `accounting_refuse_plan_allocation_change` is shared by `treatment_plan_allocations`, which has a `status` column, and `treatment_plan_allocation_lines`,
-- which does not. On a DELETE outside a tenant deletion the first branch was false, so the second condition was evaluated and touched `OLD.status` on a table without
-- it - `record "old" has no field "status"` - before the intended RAISE could run. The delete was refused either way, but the message named a column that does not
-- exist and the guard read as broken rather than as deliberate.
--
-- The status check now runs only for the table that has the column, so a line gets the same sentence the allocation gets: allocations are immutable outside the
-- audited tenant erasure.
CREATE OR REPLACE FUNCTION accounting_refuse_plan_allocation_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND accounting_tenant_is_being_deleted(OLD.organization_id) THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'treatment_plan_allocations' THEN
    IF OLD.status = 'draft' AND NEW.status = 'approved'
       AND OLD.approved_by IS NULL AND NEW.approved_by IS NOT NULL AND OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL
       AND NEW.prepared_by IS DISTINCT FROM NEW.approved_by
       AND (to_jsonb(OLD) - ARRAY['status','approved_by','approved_at']) =
           (to_jsonb(NEW) - ARRAY['status','approved_by','approved_at']) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Treatment plan accounting allocations are immutable' USING ERRCODE = '23514';
END $$;
