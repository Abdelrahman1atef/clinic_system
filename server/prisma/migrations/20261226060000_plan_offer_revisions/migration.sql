-- 079 WP-07 T130-01 (COMM-11): the price a clinic was quoted, kept so it can be reproduced.
--
-- Additive: one table and nothing that exists changes shape. `plans.price_monthly` / `price_yearly` stay what the console edits, and they are the reason
-- this table exists: a subscription carries `plan_id` and `cycle` and no amount, so the price it is charged is read off the plan row at billing time and a
-- repricing silently changes what an existing clinic pays. A revision is what a quote, an order or an invoice is bound to instead.
--
-- Immutable by intent: a correction is a new revision whose window starts when the old one's ends, never an update to a row a document already names.
CREATE TABLE "plan_offer_revisions" (
  "id" UUID NOT NULL,
  "plan_id" UUID NOT NULL,
  "revision" INTEGER NOT NULL,
  "cycle" "BillingCycle" NOT NULL,
  "price_minor" BIGINT NOT NULL,
  "currency" VARCHAR(3) NOT NULL,
  "minor_digits" INTEGER NOT NULL DEFAULT 2,
  "market" VARCHAR(2),
  "tax_basis" VARCHAR(40),
  "tax_rate_bp" INTEGER,
  "rate_version" VARCHAR(40),
  "rounding_rule" VARCHAR(40) NOT NULL DEFAULT 'half_up',
  "effective_from" TIMESTAMPTZ(6) NOT NULL,
  "effective_to" TIMESTAMPTZ(6),
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "plan_offer_revisions_pkey" PRIMARY KEY ("id")
);

-- One revision number per plan and term, so "the fourth monthly offer for this plan" names exactly one row.
CREATE UNIQUE INDEX "plan_offer_revisions_plan_id_cycle_revision_key" ON "plan_offer_revisions"("plan_id","cycle","revision");
-- The lookup a quote makes: the revision whose window covers an instant.
CREATE INDEX "plan_offer_revisions_plan_id_cycle_effective_from_idx" ON "plan_offer_revisions"("plan_id","cycle","effective_from");

-- Restricted, like the plan itself: a plan with revisions issued against it is retired, not deleted.
ALTER TABLE "plan_offer_revisions" ADD CONSTRAINT "plan_offer_revisions_plan_id_fkey"
  FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- No row-level policy: a plan is platform-level and carries no `organization_id`, so this table is global for the same reason `plans` is.
