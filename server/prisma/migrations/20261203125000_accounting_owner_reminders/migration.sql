CREATE TYPE "AccountingReminder" AS ENUM ('deposit_tax', 'prior_corrections', 'payer_terms', 'doctor_contracts');

ALTER TABLE "accounting_books"
    ADD COLUMN "pending_reminders" "AccountingReminder"[] NOT NULL DEFAULT ARRAY[]::"AccountingReminder"[];
