-- Audit 2026-10-19 (AUD-17): one live subscription invoice per subscription period. A renewal interrupted after its
-- invoice was made (a gateway time-out, a restart) used to invoice the same period again on the next hourly run; the
-- renewal now finds the period's invoice first, and this index refuses a second one if two runs ever race.
-- Hand-written partial unique index (Prisma cannot express a WHERE clause — the same as encounters_appointment_active).
-- No data step: under forced row-level security a check query would see nothing; the index build itself fails loudly
-- if duplicates exist (none can before this fix ships with 032, which had no production rows).
CREATE UNIQUE INDEX "platform_invoices_subscription_period_key"
  ON "platform_invoices" ("subscription_id", "period_start")
  WHERE "kind" = 'subscription' AND "status" <> 'void';
