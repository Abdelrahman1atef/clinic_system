-- The disposal request hash is part of the original T013 schema migration. This retained no-op
-- keeps databases that recorded this failed development-only experiment able to resolve history.
SELECT 1;
