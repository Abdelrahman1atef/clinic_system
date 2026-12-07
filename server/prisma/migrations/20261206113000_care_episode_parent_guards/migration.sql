-- Add the reviewed same-tenant parent guards for every FK introduced by the care-episode migrations.
-- This helper is idempotent and retains the repository's tenant-integrity rule for all existing clinic relations.
SELECT public.ensure_parent_tenant_guards();
