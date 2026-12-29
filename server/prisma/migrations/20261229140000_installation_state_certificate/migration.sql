-- T132 (079 WP-04): the certificate this installation holds, recorded in its own state row.
--
-- The transfer record says which certificate is current for the clinic; this column says which one this machine actually holds. They are two
-- different facts and the promotion is the moment they are made equal: a replacement that promoted itself without the record would have a
-- column here and no record naming it, and the workstation's pairing refusal is what makes that useless rather than merely suspicious.
--
-- Nullable because an installation that has never been promoted has no certificate of its own to name, and a default would be a value that
-- looks like one. Nothing authorises on this column: the authorisation is the approved transfer row, and this is what the machine can say about
-- itself when it is asked.
--
-- No grant changes: `installation_states` is owner-only already, and a column inherits its table's grants.

ALTER TABLE "installation_states" ADD COLUMN "certificate_thumbprint" VARCHAR(64);
