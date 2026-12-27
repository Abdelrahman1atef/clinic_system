-- 079 WP-07 T068-01: the subscription's kind, and the plan a non-plan subscription does not have.
--
-- `plan` is the product subscription this table has always held; `software` is a recurring capability subscription; `service` is an independent one
-- (backup quota, hosting) whose lapse must leave clinical access alone. Defaulted to `plan`, so every existing row keeps its meaning and dropping the
-- column leaves them valid.
CREATE TYPE "SubscriptionKind" AS ENUM ('plan', 'software', 'service');
ALTER TABLE "subscriptions" ADD COLUMN "kind" "SubscriptionKind" NOT NULL DEFAULT 'plan';

-- A software or service subscription is not sold as a plan, and a placeholder plan row would make the plan question answer with a row nobody bought.
ALTER TABLE "subscriptions" ALTER COLUMN "plan_id" DROP NOT NULL;

-- The kind and the plan agree, in both directions: a plan subscription has a plan, and only a plan subscription has one. Without this, kind='plan' with
-- a null plan is legal and every reader has to defend against a shape the writer could have refused.
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_kind_agree"
    CHECK (("kind" = 'plan') = ("plan_id" IS NOT NULL));
