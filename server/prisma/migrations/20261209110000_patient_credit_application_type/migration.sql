-- rollback-safe: retain the additive enum label on application rollback; existing values and rows are unchanged.
ALTER TYPE "CareFinancialRequestType" ADD VALUE 'patient_credit_application';
