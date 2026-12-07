-- Rollback-safe: additive enum labels are unused by the old app until application rollout; PostgreSQL enum labels are retained on rollback.
ALTER TYPE "InvoiceDiscountRequestStatus" ADD VALUE 'expired';
ALTER TYPE "InvoiceDiscountRequestStatus" ADD VALUE 'invalidated';
ALTER TYPE "ProcedureReturnStatus" ADD VALUE 'expired';
ALTER TYPE "ProcedureReturnStatus" ADD VALUE 'invalidated';