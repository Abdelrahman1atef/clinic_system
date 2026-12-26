-- T031-02 (079 WP-04, G12): the installation's identity - one row, minted once, and the public half of the key it proves itself with.
--
-- No organisation column and no RLS policy, for the same reason `installation_states` has none: this is a fact about the installation, which
-- exists before any clinic does. It travels in the backup dump, so a restored copy carries the identity it was taken under - and the private
-- key does not travel with it, because it is a file on the host rather than a column here. A copy restored without that file is an
-- installation that cannot prove itself, which is the property the specification asks for rather than an accident.
--
-- No row is inserted here: an installation that has not minted has no identity, and a default row would be an identity nobody generated.
CREATE TABLE "installation_identities" (
    "id" VARCHAR(20) NOT NULL DEFAULT 'installation',
    "identifier" VARCHAR(64) NOT NULL,
    "public_key" TEXT NOT NULL,
    "algorithm" VARCHAR(20) NOT NULL DEFAULT 'ed25519',
    "minted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "minted_by" VARCHAR(120),

    CONSTRAINT "installation_identities_pkey" PRIMARY KEY ("id")
);

-- One identity, ever. A second row is a second installation inside one database, which nothing else in the product can represent.
ALTER TABLE "installation_identities" ADD CONSTRAINT "installation_identities_single_row" CHECK ("id" = 'installation');

-- Two installations must never answer to one identifier: it is what a registration and a licence are bound to.
CREATE UNIQUE INDEX "installation_identities_identifier_key" ON "installation_identities"("identifier");
