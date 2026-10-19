-- 032 (spec App. A: tables are snake_case plural): the single-row ZATCA chain table takes a plural name.
ALTER TABLE "einvoice_chain" RENAME TO "einvoice_chains";
ALTER TABLE "einvoice_chains" RENAME CONSTRAINT "einvoice_chain_pkey" TO "einvoice_chains_pkey";
