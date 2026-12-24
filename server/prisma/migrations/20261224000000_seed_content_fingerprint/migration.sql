-- Pre-recorded clinic content that updates with the product (docs/agents/content-packs.md, #604).
-- `seed_hash` is the fingerprint of the content the product shipped when it last wrote the row. A later
-- release writes a row only while its content still matches this fingerprint; a row the clinic edited is
-- left alone and offered to the owner instead. NULL means "seeded before this column existed": the base is
-- unknown, so the row is never overwritten automatically.
ALTER TABLE "clinical_catalog_items" ADD COLUMN "seed_hash" VARCHAR(64);
ALTER TABLE "text_suggestions" ADD COLUMN "seed_hash" VARCHAR(64);
