-- Only safe before new refunds have been classified.
ALTER TABLE "payments" DROP COLUMN "refund_kind";
DROP TYPE "PaymentRefundKind";
