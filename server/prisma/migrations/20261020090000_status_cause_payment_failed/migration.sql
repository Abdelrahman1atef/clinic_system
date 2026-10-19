-- 032 (MVP v1.27 §25 rules B2, B8–B9): a clinic past due or suspended because a subscription payment failed.
-- Its own migration: an enum value cannot be used in the transaction that adds it.
-- rollback-safe: additive enum value
ALTER TYPE "StatusCause" ADD VALUE 'payment_failed';
