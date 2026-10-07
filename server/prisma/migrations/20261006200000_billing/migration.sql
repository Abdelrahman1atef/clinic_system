-- CreateEnum
CREATE TYPE "ServiceStatus" AS ENUM ('active', 'inactive');

-- CreateEnum
CREATE TYPE "LineKind" AS ENUM ('consultation', 'procedure', 'medication', 'other');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('draft', 'issued', 'partially_paid', 'paid', 'overdue', 'cancelled', 'refunded');

-- CreateEnum
CREATE TYPE "DiscountType" AS ENUM ('fixed', 'percentage');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('cash', 'card', 'bank_transfer', 'insurance', 'other');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('completed', 'refunded');

-- CreateEnum
CREATE TYPE "PaymentKind" AS ENUM ('payment', 'refund');

-- CreateEnum
CREATE TYPE "VatExemptReason" AS ENUM ('none', 'citizen');

-- CreateEnum
CREATE TYPE "InsurerPaymentMethod" AS ENUM ('bank_transfer', 'cheque', 'other');

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "default_follow_up_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "default_new_consultation_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "payment_terms_days" SMALLINT NOT NULL DEFAULT 0,
ADD COLUMN     "vat_exempt_citizens" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "vat_rate" DECIMAL(5,2) NOT NULL DEFAULT 15;

-- AlterTable: services (022 data steps: price -> default_price, free-text status -> enum, organization_id from the branch)
ALTER TABLE "services"
ADD COLUMN     "category_id" UUID,
ADD COLUMN     "code" VARCHAR(30),
ADD COLUMN     "default_price" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "line_kind" "LineKind" NOT NULL DEFAULT 'procedure',
ADD COLUMN     "name_ar" VARCHAR(255),
ADD COLUMN     "organization_id" UUID,
ADD COLUMN     "specialty" VARCHAR(50),
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "vat_exempt" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "status_new" "ServiceStatus" NOT NULL DEFAULT 'active';

UPDATE "services" SET "default_price" = "price";
UPDATE "services" SET "status_new" = CASE WHEN "status" = 'active' THEN 'active'::"ServiceStatus" ELSE 'inactive'::"ServiceStatus" END;
UPDATE "services" s SET "organization_id" = b."organization_id" FROM "branches" b WHERE b."id" = s."branch_id";

ALTER TABLE "services" ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "services" DROP COLUMN "price";
ALTER TABLE "services" DROP COLUMN "status";
ALTER TABLE "services" RENAME COLUMN "status_new" TO "status";

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "follow_up_fee" DECIMAL(12,2),
ADD COLUMN     "new_consultation_fee" DECIMAL(12,2);

-- CreateTable
CREATE TABLE "service_categories" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "name_ar" VARCHAR(100),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "encounter_id" UUID,
    "treatment_plan_id" UUID,
    "invoice_number" VARCHAR(20),
    "invoice_date" DATE NOT NULL,
    "due_date" DATE,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'draft',
    "file_type" "FileType" NOT NULL DEFAULT 'cash',
    "insurance_company_id" UUID,
    "discount_pct" DECIMAL(5,2),
    "copay_pct" DECIMAL(5,2),
    "medication_copay_pct" DECIMAL(5,2),
    "coverage_expired" BOOLEAN NOT NULL DEFAULT false,
    "vat_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "vat_exempt_reason" "VatExemptReason" NOT NULL DEFAULT 'none',
    "discount_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "discount_type" "DiscountType",
    "subtotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "tax_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "patient_total" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "insurer_total" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "patient_paid" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "insurer_paid" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "credit_patient" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "credit_insurer" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "patient_balance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "insurer_balance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "paid_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "balance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "issued_at" TIMESTAMP(3),
    "issued_by" UUID,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by" UUID,
    "cancellation_reason" TEXT,
    "notes" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_items" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "service_id" UUID,
    "procedure_id" UUID,
    "planned_procedure_id" UUID,
    "line_kind" "LineKind" NOT NULL DEFAULT 'procedure',
    "description" VARCHAR(255) NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit_price" DECIMAL(12,2) NOT NULL,
    "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(12,2) NOT NULL,
    "tooth_number" SMALLINT,
    "vat_exempt" BOOLEAN NOT NULL DEFAULT false,
    "patient_share" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "insurer_share" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "patient_tax" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "insurer_tax" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "payment_number" VARCHAR(20) NOT NULL,
    "kind" "PaymentKind" NOT NULL DEFAULT 'payment',
    "refund_of_payment_id" UUID,
    "amount" DECIMAL(12,2) NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "payment_date" DATE NOT NULL,
    "reference_number" VARCHAR(100),
    "notes" TEXT,
    "refund_reason" TEXT,
    "status" "PaymentStatus" NOT NULL DEFAULT 'completed',
    "received_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_notes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "credit_number" VARCHAR(20) NOT NULL,
    "reason" TEXT NOT NULL,
    "procedure_id" UUID,
    "patient_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "insurer_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "patient_tax" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "insurer_tax" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurer_payments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "insurance_company_id" UUID NOT NULL,
    "payment_number" VARCHAR(20) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "payment_date" DATE NOT NULL,
    "method" "InsurerPaymentMethod" NOT NULL,
    "reference_number" VARCHAR(100),
    "notes" TEXT,
    "received_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "insurer_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurer_payment_allocations" (
    "id" UUID NOT NULL,
    "insurer_payment_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "insurer_payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_categories_organization_id_name_key" ON "service_categories"("organization_id", "name");

-- CreateIndex
CREATE INDEX "invoices_patient_id_status_idx" ON "invoices"("patient_id", "status");

-- CreateIndex
CREATE INDEX "invoices_branch_id_invoice_date_idx" ON "invoices"("branch_id", "invoice_date");

-- CreateIndex
CREATE INDEX "invoices_insurance_company_id_status_idx" ON "invoices"("insurance_company_id", "status");

-- CreateIndex
CREATE INDEX "invoices_treatment_plan_id_idx" ON "invoices"("treatment_plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_organization_id_invoice_number_key" ON "invoices"("organization_id", "invoice_number");

-- CreateIndex
CREATE INDEX "invoice_items_invoice_id_idx" ON "invoice_items"("invoice_id");

-- CreateIndex
CREATE INDEX "invoice_items_procedure_id_idx" ON "invoice_items"("procedure_id");

-- CreateIndex
CREATE INDEX "invoice_items_planned_procedure_id_idx" ON "invoice_items"("planned_procedure_id");

-- CreateIndex
CREATE INDEX "payments_patient_id_payment_date_idx" ON "payments"("patient_id", "payment_date");

-- CreateIndex
CREATE INDEX "payments_invoice_id_idx" ON "payments"("invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_organization_id_payment_number_key" ON "payments"("organization_id", "payment_number");

-- CreateIndex
CREATE INDEX "credit_notes_invoice_id_idx" ON "credit_notes"("invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_organization_id_credit_number_key" ON "credit_notes"("organization_id", "credit_number");

-- CreateIndex
CREATE INDEX "insurer_payments_insurance_company_id_payment_date_idx" ON "insurer_payments"("insurance_company_id", "payment_date");

-- CreateIndex
CREATE UNIQUE INDEX "insurer_payments_organization_id_payment_number_key" ON "insurer_payments"("organization_id", "payment_number");

-- CreateIndex
CREATE INDEX "insurer_payment_allocations_invoice_id_idx" ON "insurer_payment_allocations"("invoice_id");

-- CreateIndex
CREATE INDEX "insurer_payment_allocations_insurer_payment_id_idx" ON "insurer_payment_allocations"("insurer_payment_id");

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "service_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_categories" ADD CONSTRAINT "service_categories_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_treatment_plan_id_fkey" FOREIGN KEY ("treatment_plan_id") REFERENCES "treatment_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_insurance_company_id_fkey" FOREIGN KEY ("insurance_company_id") REFERENCES "insurance_companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_issued_by_fkey" FOREIGN KEY ("issued_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_cancelled_by_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_planned_procedure_id_fkey" FOREIGN KEY ("planned_procedure_id") REFERENCES "planned_procedures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_refund_of_payment_id_fkey" FOREIGN KEY ("refund_of_payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_received_by_fkey" FOREIGN KEY ("received_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurer_payments" ADD CONSTRAINT "insurer_payments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurer_payments" ADD CONSTRAINT "insurer_payments_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurer_payments" ADD CONSTRAINT "insurer_payments_insurance_company_id_fkey" FOREIGN KEY ("insurance_company_id") REFERENCES "insurance_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurer_payments" ADD CONSTRAINT "insurer_payments_received_by_fkey" FOREIGN KEY ("received_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurer_payment_allocations" ADD CONSTRAINT "insurer_payment_allocations_insurer_payment_id_fkey" FOREIGN KEY ("insurer_payment_id") REFERENCES "insurer_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurer_payment_allocations" ADD CONSTRAINT "insurer_payment_allocations_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-written constraints (not expressible in the Prisma schema)
CREATE UNIQUE INDEX "services_organization_code_key" ON "services"("organization_id", "code") WHERE "code" IS NOT NULL;
CREATE UNIQUE INDEX "invoices_encounter_live_key" ON "invoices"("encounter_id") WHERE "encounter_id" IS NOT NULL AND "status" <> 'cancelled';

ALTER TABLE "organizations" ADD CONSTRAINT "organizations_payment_terms_days_check" CHECK ("payment_terms_days" BETWEEN 0 AND 365);
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_vat_rate_check" CHECK ("vat_rate" BETWEEN 0 AND 100);
ALTER TABLE "services" ADD CONSTRAINT "services_default_price_check" CHECK ("default_price" >= 0);
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_quantity_check" CHECK ("quantity" >= 1);
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_discount_check" CHECK ("discount" >= 0 AND "discount" <= "unit_price" * "quantity");
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_check" CHECK ("amount" > 0);
ALTER TABLE "insurer_payments" ADD CONSTRAINT "insurer_payments_amount_check" CHECK ("amount" > 0);
ALTER TABLE "insurer_payment_allocations" ADD CONSTRAINT "insurer_payment_allocations_amount_check" CHECK ("amount" > 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_percentages_check" CHECK (
  ("discount_pct" IS NULL OR "discount_pct" BETWEEN 0 AND 100) AND ("copay_pct" IS NULL OR "copay_pct" BETWEEN 0 AND 100)
  AND ("medication_copay_pct" IS NULL OR "medication_copay_pct" BETWEEN 0 AND 100) AND "vat_rate" BETWEEN 0 AND 100);
