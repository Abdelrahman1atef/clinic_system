CREATE TYPE "AccountingContractMode" AS ENUM ('prepaid', 'accrual');

CREATE TABLE accounting_contract_schedules (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  book_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  name varchar(255) NOT NULL CHECK (btrim(name) <> ''),
  mode "AccountingContractMode" NOT NULL,
  start_day date NOT NULL,
  end_day date NOT NULL,
  total_minor bigint NOT NULL CHECK (total_minor > 0),
  expense_account_id uuid NOT NULL,
  prepayment_account_id uuid,
  funding_account_id uuid,
  actor_id uuid NOT NULL,
  idempotency_key varchar(128) NOT NULL,
  request_hash varchar(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, book_id, id),
  UNIQUE (organization_id, book_id, idempotency_key),
  CHECK (start_day = date_trunc('month', start_day)::date AND end_day = date_trunc('month', end_day)::date AND end_day >= start_day),
  CHECK ((mode = 'prepaid' AND prepayment_account_id IS NOT NULL AND funding_account_id IS NOT NULL)
      OR (mode = 'accrual' AND prepayment_account_id IS NULL AND funding_account_id IS NULL)),
  FOREIGN KEY (organization_id, book_id) REFERENCES accounting_books(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, expense_account_id) REFERENCES accounting_accounts(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, prepayment_account_id) REFERENCES accounting_accounts(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, funding_account_id) REFERENCES accounting_accounts(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE TABLE accounting_fixed_assets (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  book_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  asset_number varchar(100) NOT NULL,
  name varchar(255) NOT NULL CHECK (btrim(name) <> ''),
  location varchar(255),
  asset_account_id uuid NOT NULL,
  funding_account_id uuid NOT NULL,
  cost_minor bigint NOT NULL CHECK (cost_minor > 0),
  residual_minor bigint NOT NULL CHECK (residual_minor >= 0 AND residual_minor < cost_minor),
  acquired_on date NOT NULL,
  in_service_on date NOT NULL,
  useful_months integer NOT NULL CHECK (useful_months BETWEEN 1 AND 1200),
  acquisition_event_id uuid NOT NULL UNIQUE,
  disposed_on date,
  disposal_event_id uuid UNIQUE,
  disposal_proceeds_minor bigint,
  disposal_request_hash varchar(64),
  actor_id uuid NOT NULL,
  idempotency_key varchar(128) NOT NULL,
  request_hash varchar(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, book_id, id),
  UNIQUE (organization_id, book_id, asset_number),
  UNIQUE (organization_id, book_id, idempotency_key),
  CHECK (acquired_on <= in_service_on),
  CHECK ((disposed_on IS NULL AND disposal_event_id IS NULL AND disposal_proceeds_minor IS NULL AND disposal_request_hash IS NULL)
      OR (disposed_on IS NOT NULL AND disposal_event_id IS NOT NULL AND disposal_proceeds_minor >= 0 AND disposal_request_hash IS NOT NULL)),
  FOREIGN KEY (organization_id, book_id) REFERENCES accounting_books(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, asset_account_id) REFERENCES accounting_accounts(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, funding_account_id) REFERENCES accounting_accounts(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, acquisition_event_id) REFERENCES accounting_source_events(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, disposal_event_id) REFERENCES accounting_source_events(organization_id, book_id, id) ON DELETE RESTRICT
);

CREATE TABLE accounting_contract_schedule_lines (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  book_id uuid NOT NULL,
  contract_id uuid NOT NULL,
  line_number integer NOT NULL CHECK (line_number > 0),
  period_start date NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  event_id uuid NOT NULL UNIQUE,
  UNIQUE (organization_id, book_id, id),
  UNIQUE (organization_id, book_id, contract_id, line_number),
  FOREIGN KEY (organization_id, book_id, contract_id) REFERENCES accounting_contract_schedules(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, event_id) REFERENCES accounting_source_events(organization_id, book_id, id) ON DELETE RESTRICT
);
CREATE INDEX accounting_contract_schedules_branch_date_idx ON accounting_contract_schedules(organization_id, book_id, branch_id, start_day);
CREATE INDEX accounting_contract_schedule_lines_period_idx ON accounting_contract_schedule_lines(organization_id, book_id, period_start);

CREATE TABLE accounting_asset_schedule_lines (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  book_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  line_number integer NOT NULL CHECK (line_number > 0),
  period_start date NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  event_id uuid NOT NULL UNIQUE,
  UNIQUE (organization_id, book_id, id),
  UNIQUE (organization_id, book_id, asset_id, line_number),
  FOREIGN KEY (organization_id, book_id, asset_id) REFERENCES accounting_fixed_assets(organization_id, book_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, book_id, event_id) REFERENCES accounting_source_events(organization_id, book_id, id) ON DELETE RESTRICT
);
CREATE INDEX accounting_asset_schedule_lines_period_idx ON accounting_asset_schedule_lines(organization_id, book_id, period_start);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['accounting_contract_schedules','accounting_contract_schedule_lines','accounting_fixed_assets','accounting_asset_schedule_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY accounting_cost_tenant ON %I USING (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid) WITH CHECK (organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

CREATE FUNCTION accounting_schedule_actor_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.actor_id AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'Accounting schedule actor belongs to another organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_contract_actor_guard BEFORE INSERT ON accounting_contract_schedules
  FOR EACH ROW EXECUTE FUNCTION accounting_schedule_actor_guard();
CREATE TRIGGER accounting_asset_actor_guard BEFORE INSERT ON accounting_fixed_assets
  FOR EACH ROW EXECUTE FUNCTION accounting_schedule_actor_guard();

CREATE FUNCTION accounting_contract_schedule_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Contract schedules and installments are immutable' USING ERRCODE = '23514'; END $$;
CREATE TRIGGER accounting_contract_schedule_immutable BEFORE UPDATE OR DELETE ON accounting_contract_schedules
  FOR EACH ROW EXECUTE FUNCTION accounting_contract_schedule_immutable();
CREATE TRIGGER accounting_contract_line_immutable BEFORE UPDATE OR DELETE ON accounting_contract_schedule_lines
  FOR EACH ROW EXECUTE FUNCTION accounting_contract_schedule_immutable();
CREATE TRIGGER accounting_asset_line_immutable BEFORE UPDATE OR DELETE ON accounting_asset_schedule_lines
  FOR EACH ROW EXECUTE FUNCTION accounting_contract_schedule_immutable();
CREATE FUNCTION accounting_fixed_asset_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Fixed assets are immutable' USING ERRCODE = '23514'; END IF;
  IF OLD.disposed_on IS NOT NULL OR
     (to_jsonb(OLD) - ARRAY['disposed_on','disposal_event_id','disposal_proceeds_minor','disposal_request_hash']) IS DISTINCT FROM
     (to_jsonb(NEW) - ARRAY['disposed_on','disposal_event_id','disposal_proceeds_minor','disposal_request_hash']) OR
     NEW.disposed_on IS NULL OR NEW.disposal_event_id IS NULL OR NEW.disposal_proceeds_minor IS NULL OR NEW.disposal_request_hash IS NULL THEN
    RAISE EXCEPTION 'Only a one-time linked disposal is allowed for a fixed asset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_fixed_asset_guard BEFORE UPDATE OR DELETE ON accounting_fixed_assets
  FOR EACH ROW EXECUTE FUNCTION accounting_fixed_asset_guard();
