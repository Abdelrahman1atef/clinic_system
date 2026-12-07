CREATE TYPE "AccountingStockMethod" AS ENUM ('fifo', 'moving_average');
CREATE TYPE "AccountingPeriodStatus" AS ENUM ('open', 'in_review', 'published');

CREATE TABLE "accounting_books" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
    "minor_digits" INTEGER NOT NULL CHECK ("minor_digits" BETWEEN 0 AND 3),
    "timezone" TEXT NOT NULL,
    "fiscal_start_month" INTEGER NOT NULL CHECK ("fiscal_start_month" BETWEEN 1 AND 12),
    "cutover_day" DATE NOT NULL,
    "stock_method" "AccountingStockMethod" NOT NULL,
    "activated_at" TIMESTAMP(3),
    CONSTRAINT "accounting_books_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "accounting_books_organization_id_fkey" FOREIGN KEY ("organization_id")
        REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "accounting_books_organization_id_key" ON "accounting_books"("organization_id");
CREATE UNIQUE INDEX "accounting_books_organization_id_id_key" ON "accounting_books"("organization_id", "id");

CREATE FUNCTION "accounting_guard_activated_book"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."activated_at" IS NOT NULL AND
        ROW(NEW."organization_id", NEW."currency", NEW."minor_digits", NEW."timezone", NEW."fiscal_start_month", NEW."cutover_day", NEW."activated_at")
        IS DISTINCT FROM
        ROW(OLD."organization_id", OLD."currency", OLD."minor_digits", OLD."timezone", OLD."fiscal_start_month", OLD."cutover_day", OLD."activated_at")
    THEN
        RAISE EXCEPTION 'Activated accounting book settings are immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "accounting_books_guard_activated" BEFORE UPDATE ON "accounting_books"
    FOR EACH ROW EXECUTE FUNCTION "accounting_guard_activated_book"();

CREATE TABLE "accounting_periods" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "start_day" DATE NOT NULL CHECK (EXTRACT(DAY FROM "start_day") = 1),
    "status" "AccountingPeriodStatus" NOT NULL DEFAULT 'open',
    CONSTRAINT "accounting_periods_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "accounting_periods_organization_id_book_id_fkey" FOREIGN KEY ("organization_id", "book_id")
        REFERENCES "accounting_books"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "accounting_periods_organization_id_book_id_id_key" ON "accounting_periods"("organization_id", "book_id", "id");
CREATE UNIQUE INDEX "accounting_periods_organization_id_book_id_start_day_key" ON "accounting_periods"("organization_id", "book_id", "start_day");

ALTER TABLE "accounting_books" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_books" FORCE ROW LEVEL SECURITY;
CREATE POLICY "accounting_books_tenant" ON "accounting_books"
    USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
    WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "accounting_periods" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_periods" FORCE ROW LEVEL SECURITY;
CREATE POLICY "accounting_periods_tenant" ON "accounting_periods"
    USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
    WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

CREATE TYPE "AccountingAccountType" AS ENUM ('asset', 'liability', 'equity', 'revenue', 'expense');
CREATE TABLE "accounting_accounts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "code" TEXT NOT NULL CHECK (btrim("code") <> ''),
    "name_en" TEXT NOT NULL CHECK (btrim("name_en") <> ''),
    "name_ar" TEXT NOT NULL CHECK (btrim("name_ar") <> ''),
    "type" "AccountingAccountType" NOT NULL,
    "allows_posting" BOOLEAN NOT NULL DEFAULT true,
    "is_control" BOOLEAN NOT NULL DEFAULT false,
    "statement_key" TEXT NOT NULL CHECK (btrim("statement_key") <> ''),
    "retired_at" TIMESTAMP(3),
    CONSTRAINT "accounting_accounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "accounting_accounts_organization_id_book_id_fkey" FOREIGN KEY ("organization_id", "book_id")
        REFERENCES "accounting_books"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "accounting_accounts_organization_id_book_id_id_key" ON "accounting_accounts"("organization_id", "book_id", "id");
CREATE UNIQUE INDEX "accounting_accounts_organization_id_book_id_code_key" ON "accounting_accounts"("organization_id", "book_id", "code");

ALTER TABLE "accounting_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_accounts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "accounting_accounts_tenant" ON "accounting_accounts"
    USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
    WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
