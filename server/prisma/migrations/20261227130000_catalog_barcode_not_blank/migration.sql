-- #747: a barcode is never blank. The route's validator was the only guard, so anything that writes the table without it could store '' - a row the scan cannot
-- reach, holding the clinic's one ('' per organisation) slot. `addBarcode` is the table's only writer and sits behind that validator, so no row is expected to break this.
ALTER TABLE "catalog_item_barcodes" ADD CONSTRAINT "catalog_item_barcodes_barcode_not_blank_check" CHECK (btrim("barcode") <> '');
