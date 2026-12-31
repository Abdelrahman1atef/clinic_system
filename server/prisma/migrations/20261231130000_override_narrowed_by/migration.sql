-- T139 (#1178): a clinic may narrow a module the platform set, and the row must keep saying who set the restriction. `set_by` stays the platform's -
-- the next person reading the record must not conclude the clinic chose a limit it never chose - and this column names the person who narrowed it.
-- Null means the row is as its author wrote it.
ALTER TABLE "tenant_feature_overrides" ADD COLUMN "narrowed_by" uuid;
