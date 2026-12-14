-- Guard the target episode and authorizer on coordinated patient credit, and the
-- encounter on microbiology samples. The helper checks existing rows as well.
SELECT public.ensure_parent_tenant_guards();
