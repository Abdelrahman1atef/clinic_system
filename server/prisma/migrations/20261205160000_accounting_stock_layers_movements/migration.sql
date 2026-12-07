CREATE TYPE "AccountingStockMovementKind" AS ENUM ('consumption', 'write_down', 'loss');

CREATE TABLE accounting_stock_layers (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  book_id uuid NOT NULL,
  item_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  receipt_line_id uuid NOT NULL,
  received_on date NOT NULL,
  original_quantity_milli bigint NOT NULL CHECK (original_quantity_milli > 0),
  original_value_minor bigint NOT NULL CHECK (original_value_minor >= 0),
  remaining_quantity_milli bigint NOT NULL CHECK (remaining_quantity_milli >= 0 AND remaining_quantity_milli <= original_quantity_milli),
  remaining_value_minor bigint NOT NULL CHECK (remaining_value_minor >= 0 AND remaining_value_minor <= original_value_minor),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, book_id, id),
  UNIQUE (organization_id, book_id, receipt_line_id),
  FOREIGN KEY (organization_id, book_id) REFERENCES accounting_books(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, item_id) REFERENCES accounting_stock_items(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, receipt_line_id) REFERENCES accounting_stock_receipt_lines(organization_id, book_id, id) ON DELETE RESTRICT
);
CREATE INDEX accounting_stock_layers_fifo_idx ON accounting_stock_layers(organization_id, book_id, item_id, branch_id, received_on, created_at);

CREATE TABLE accounting_stock_movements (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  book_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  movement_kind "AccountingStockMovementKind" NOT NULL,
  reason varchar(500) NOT NULL CHECK (btrim(reason) <> ''),
  effective_day date NOT NULL,
  actor_id uuid NOT NULL,
  idempotency_key varchar(128) NOT NULL,
  request_hash varchar(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, book_id, id),
  UNIQUE (organization_id, book_id, idempotency_key),
  FOREIGN KEY (organization_id, book_id) REFERENCES accounting_books(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE accounting_stock_movement_lines (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  book_id uuid NOT NULL,
  movement_id uuid NOT NULL,
  item_id uuid NOT NULL,
  layer_id uuid,
  line_number integer NOT NULL CHECK (line_number > 0),
  quantity_milli bigint NOT NULL CHECK (quantity_milli > 0),
  value_minor bigint NOT NULL CHECK (value_minor >= 0),
  UNIQUE (organization_id, book_id, id),
  UNIQUE (organization_id, book_id, movement_id, line_number),
  FOREIGN KEY (organization_id, book_id) REFERENCES accounting_books(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, movement_id) REFERENCES accounting_stock_movements(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, item_id) REFERENCES accounting_stock_items(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, layer_id) REFERENCES accounting_stock_layers(organization_id, book_id, id) ON DELETE RESTRICT
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['accounting_stock_layers','accounting_stock_movements','accounting_stock_movement_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY accounting_cost_tenant ON %I USING (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid) WITH CHECK (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

CREATE FUNCTION accounting_stock_layer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Stock valuation layers are immutable' USING ERRCODE = '23514'; END IF;
  IF (to_jsonb(OLD) - ARRAY['original_value_minor','remaining_quantity_milli','remaining_value_minor']) IS DISTINCT FROM
     (to_jsonb(NEW) - ARRAY['original_value_minor','remaining_quantity_milli','remaining_value_minor']) THEN
    RAISE EXCEPTION 'Stock layer identity is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_stock_layer_guard BEFORE UPDATE OR DELETE ON accounting_stock_layers
  FOR EACH ROW EXECUTE FUNCTION accounting_stock_layer_guard();
CREATE TRIGGER accounting_stock_movement_immutable BEFORE UPDATE OR DELETE ON accounting_stock_movements
  FOR EACH ROW EXECUTE FUNCTION accounting_cost_document_immutable();
CREATE TRIGGER accounting_stock_movement_line_immutable BEFORE UPDATE OR DELETE ON accounting_stock_movement_lines
  FOR EACH ROW EXECUTE FUNCTION accounting_cost_document_immutable();
