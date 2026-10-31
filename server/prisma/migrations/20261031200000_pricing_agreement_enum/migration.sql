-- MVP v1.57 §12 (feature 057, pricing agreement): one enum value, in its own migration - PostgreSQL cannot use an added enum value in the
-- transaction that adds it. An enum value cannot be dropped: the rollback of 20261031200100 leaves it unused.
ALTER TYPE "LineKind" ADD VALUE IF NOT EXISTS 'plan_agreement';
