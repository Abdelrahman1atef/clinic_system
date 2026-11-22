-- 066 (MVP v1.65 §12 rule 49): distinguish newly recorded payment errors from credit-backed refunds.
-- Additive: historical refunds keep a null classification.
-- Rollback: prisma/rollback/20261122100000_payment_refund_kind.sql (only before new refunds have been classified).
CREATE TYPE "PaymentRefundKind" AS ENUM ('credit_due', 'payment_error');
ALTER TABLE "payments" ADD COLUMN "refund_kind" "PaymentRefundKind";
