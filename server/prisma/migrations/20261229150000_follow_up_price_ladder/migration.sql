-- Owner decision 2026-12-29: a clinic prices each follow-up in its window separately, and one control on the policy card copies one
-- price to all of them.
--
-- Additive: one table, and the backfill that keeps every existing clinic exactly where it is. The count of follow-ups is
-- `organizations.free_follow_ups` (1-20, NULL = no limit); the price of every one of them today is `organizations.default_follow_up_fee`.
--
-- A row is a price the clinic chose for a numbered follow-up. No row means that follow-up takes `default_follow_up_fee`, which is
-- what the clinic charged before this table existed - so an empty table is the old behaviour and a clinic that never opens the card
-- keeps charging what it charges now. `amount` 0 is a free follow-up and is a row, because "free" is a decision and "not set" is not.
--
-- The backfill is what a clinic would notice if it were wrong, so it is written to be a no-op in effect: every clinic that has both a
-- fee and a count gets that same fee for each follow-up it holds. A clinic with no fee, or with no limit, gets no rows - and no rows
-- means the single fee applies, so its behaviour is unchanged without a row it never chose.
-- rollback-safe: additive only. A rollback is the DROP at the bottom; no existing row or index is touched.
CREATE TABLE "follow_up_fees" (
  "id" uuid NOT NULL,
  "organization_id" uuid NOT NULL DEFAULT (NULLIF(current_setting('app.organization_id'::text, true), ''::text))::uuid,
  "sequence" smallint NOT NULL,
  "amount" decimal(13,3) NOT NULL,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "follow_up_fees_pkey" PRIMARY KEY ("id")
);

-- The number is the thing the card shows, so the same follow-up cannot hold two prices. This is the constraint the save path relies on
-- instead of a read-then-write pair: a second row for number 3 fails here rather than silently winning.
CREATE UNIQUE INDEX "follow_up_fees_organization_id_sequence_key" ON "follow_up_fees"("organization_id","sequence");
CREATE INDEX "follow_up_fees_organization_id_idx" ON "follow_up_fees"("organization_id");

-- The allowance is 1-20 (the same range `free_follow_ups` carries), and a negative fee is a refund pretending to be a price.
ALTER TABLE "follow_up_fees" ADD CONSTRAINT "follow_up_fees_sequence_range" CHECK ("sequence" >= 1 AND "sequence" <= 20);
ALTER TABLE "follow_up_fees" ADD CONSTRAINT "follow_up_fees_amount_not_negative" CHECK ("amount" >= 0);

ALTER TABLE "follow_up_fees" ADD CONSTRAINT "follow_up_fees_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Before row-level security is switched on: this INSERT runs as the migration role with no `app.organization_id` set, so with the policy
-- below in force it would be refused. Every clinic with a fee and a count gets that fee repeated for each follow-up it holds.
INSERT INTO "follow_up_fees" ("id", "organization_id", "sequence", "amount")
SELECT gen_random_uuid(), o."id", s.n, o."default_follow_up_fee"
  FROM "organizations" o
  CROSS JOIN LATERAL generate_series(1, LEAST(GREATEST(o."free_follow_ups", 1), 20)) AS s(n)
 WHERE o."default_follow_up_fee" IS NOT NULL
   AND o."free_follow_ups" IS NOT NULL;

ALTER TABLE "follow_up_fees" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "follow_up_fees" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "follow_up_fees" FOR ALL
  USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY rls_bypass ON "follow_up_fees" AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true);

SELECT public.ensure_parent_tenant_guards();

-- A rollback drops the table and with it the prices a clinic chose. The backfilled rows are recoverable from `default_follow_up_fee`;
-- the ones a clinic typed are not, which is why this table is only ever added to.
-- DROP TABLE "follow_up_fees";
