-- Ensure every eligible single-column clinic-parent foreign key has its tenant guard.
-- This includes actor references on accounting evidence tables added after the base guard migration.
SELECT * FROM public.ensure_parent_tenant_guards();
