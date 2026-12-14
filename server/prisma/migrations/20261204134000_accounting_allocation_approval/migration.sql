-- rollback-safe: This expands allocation approval state, makes approval timestamps nullable, and adds draft-only constraints/triggers; existing approved rows remain readable. Previous writers use the existing approved state, while the new superseded state is written only after the new API deploys.
ALTER TYPE "AccountingEventStatus" ADD VALUE IF NOT EXISTS 'superseded';

ALTER TABLE treatment_plan_allocations
  ALTER COLUMN approved_at DROP NOT NULL,
  ALTER COLUMN approved_at DROP DEFAULT,
  ALTER COLUMN status SET DEFAULT 'draft';
ALTER TABLE treatment_plan_allocations DROP CONSTRAINT treatment_plan_allocations_status_check;
ALTER TABLE treatment_plan_allocations ADD CONSTRAINT treatment_plan_allocations_status_check
  CHECK (status IN ('draft', 'approved', 'superseded'));

CREATE UNIQUE INDEX treatment_plan_allocation_one_draft_per_plan
  ON treatment_plan_allocations (treatment_plan_id) WHERE status = 'draft';

CREATE OR REPLACE FUNCTION accounting_refuse_plan_allocation_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND accounting_tenant_is_being_deleted(OLD.organization_id) THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'draft' AND NEW.status = 'approved'
     AND OLD.approved_by IS NULL AND NEW.approved_by IS NOT NULL AND OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL
     AND NEW.prepared_by IS DISTINCT FROM NEW.approved_by
     AND (to_jsonb(OLD) - ARRAY['status','approved_by','approved_at']) =
         (to_jsonb(NEW) - ARRAY['status','approved_by','approved_at']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Treatment plan accounting allocations are immutable' USING ERRCODE = '23514';
END $$;

CREATE OR REPLACE FUNCTION accounting_guard_plan_allocation_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior_approver UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM treatment_plans p
      JOIN plan_agreements a ON a.treatment_plan_id = p.id AND a.organization_id = p.organization_id
      JOIN accounting_books b ON b.organization_id = p.organization_id
      WHERE p.id = NEW.treatment_plan_id AND p.organization_id = NEW.organization_id
        AND a.id = NEW.agreement_id AND a.pricing_mode = 'fixed_plan'
        AND b.id = NEW.book_id AND b.activated_at IS NOT NULL
    ) THEN RAISE EXCEPTION 'Invalid treatment plan allocation parent' USING ERRCODE = '23514'; END IF;
    SELECT prior.approved_by INTO prior_approver FROM treatment_plan_allocations prior
      WHERE prior.treatment_plan_id = NEW.treatment_plan_id AND prior.status = 'approved' ORDER BY prior.version DESC LIMIT 1;
    IF NEW.status = 'approved' AND prior_approver = NEW.approved_by THEN
      RAISE EXCEPTION 'Allocation approval requires a different actor after posting' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    SELECT prior.approved_by INTO prior_approver FROM treatment_plan_allocations prior
      WHERE prior.treatment_plan_id = NEW.treatment_plan_id AND prior.status = 'approved' AND prior.id <> NEW.id
      ORDER BY prior.version DESC LIMIT 1;
    IF NEW.status <> 'approved' OR NEW.prepared_by = NEW.approved_by OR prior_approver = NEW.approved_by THEN
      RAISE EXCEPTION 'Invalid allocation approval actor or state' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER treatment_plan_allocation_approval_guard BEFORE UPDATE ON treatment_plan_allocations
  FOR EACH ROW EXECUTE FUNCTION accounting_guard_plan_allocation_parent();
