-- T139: an owner's module switch has no end date. It holds until it is changed, so the row's `ends_at` is null and the queries that used to compare it
-- against now() must keep such a row rather than drop it. `reason` stays NOT NULL: every switch says why it was made.
ALTER TABLE "tenant_feature_overrides" ALTER COLUMN "ends_at" DROP NOT NULL;
