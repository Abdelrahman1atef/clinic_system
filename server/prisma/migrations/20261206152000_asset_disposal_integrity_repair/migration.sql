-- Repair databases that applied the original asset schema before the disposal request hash was added.
-- The value is recovered only from the immutable linked source event; do not invent hashes for old history.
ALTER TABLE accounting_fixed_assets
  ADD COLUMN IF NOT EXISTS disposal_request_hash varchar(64);

UPDATE accounting_fixed_assets AS asset
SET disposal_request_hash = event.payload_hash
FROM accounting_source_events AS event
WHERE asset.disposal_event_id = event.id
  AND asset.organization_id = event.organization_id
  AND asset.book_id = event.book_id
  AND asset.disposed_on IS NOT NULL
  AND asset.disposal_request_hash IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM accounting_fixed_assets
    WHERE (disposed_on IS NULL AND (disposal_event_id IS NOT NULL OR disposal_proceeds_minor IS NOT NULL OR disposal_request_hash IS NOT NULL))
       OR (disposed_on IS NOT NULL AND (disposal_event_id IS NULL OR disposal_proceeds_minor IS NULL OR disposal_request_hash IS NULL))
  ) THEN
    RAISE EXCEPTION 'Fixed asset disposal history is incomplete; resolve linked source evidence before continuing';
  END IF;

  ALTER TABLE accounting_fixed_assets
    DROP CONSTRAINT IF EXISTS accounting_fixed_assets_disposal_complete_check;
  ALTER TABLE accounting_fixed_assets
    ADD CONSTRAINT accounting_fixed_assets_disposal_complete_check CHECK (
      (disposed_on IS NULL AND disposal_event_id IS NULL AND disposal_proceeds_minor IS NULL AND disposal_request_hash IS NULL)
      OR (disposed_on IS NOT NULL AND disposal_event_id IS NOT NULL AND disposal_proceeds_minor >= 0 AND disposal_request_hash IS NOT NULL)
    );
END $$;

CREATE OR REPLACE FUNCTION accounting_fixed_asset_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Fixed assets are immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.disposed_on IS NOT NULL OR
     (to_jsonb(OLD) - ARRAY['disposed_on','disposal_event_id','disposal_proceeds_minor','disposal_request_hash']) IS DISTINCT FROM
     (to_jsonb(NEW) - ARRAY['disposed_on','disposal_event_id','disposal_proceeds_minor','disposal_request_hash']) OR
     NEW.disposed_on IS NULL OR NEW.disposal_event_id IS NULL OR NEW.disposal_proceeds_minor IS NULL OR NEW.disposal_request_hash IS NULL THEN
    RAISE EXCEPTION 'Only a one-time linked disposal is allowed for a fixed asset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS accounting_fixed_asset_guard ON accounting_fixed_assets;
CREATE TRIGGER accounting_fixed_asset_guard BEFORE UPDATE OR DELETE ON accounting_fixed_assets
  FOR EACH ROW EXECUTE FUNCTION accounting_fixed_asset_guard();
