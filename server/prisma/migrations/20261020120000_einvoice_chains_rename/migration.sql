-- 032 (spec App. A: tables are snake_case plural): the single-row ZATCA chain table takes a plural name.
-- rollback-safe: the table was created earlier in this same unreleased feature (032); no deployed release reads the old name
ALTER TABLE "einvoice_chain" RENAME TO "einvoice_chains";
ALTER TABLE "einvoice_chains" RENAME CONSTRAINT "einvoice_chain_pkey" TO "einvoice_chains_pkey";
