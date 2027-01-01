import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { requireAnyPermission, requirePermission, requireRoles } from '../../middleware/role.middleware';
import { validateRequestWith } from '../../middleware/validate.middleware';
import { activateOpening, approvePlanAllocation, createBookSetup, getBookSetup, listAccountingAccounts, listAccountingEvents, listPlanAllocations, preparePlanAllocation, previewBankStatementCsv, retryAccountingEvent, updateBookReminders } from './accounting.controller';
import { validateAccountingEventId, validateAccountingEventStatus, validateBankCsvPreview, validateBankStatementImport, validateBankStatementId, validateBankStatementMatch, validateBookReminders, validateBookSetup, validateOpening, validatePlanAllocation, validatePlanAllocationId } from './accounting.validator';
import { createAccountingStockItem, createAccountingStockMovement, createAccountingSupplier, createAccountingSupplierBill, listAccountingStockBalances, listAccountingStockHolds, listAccountingStockItems, listAccountingStockMovements, listAccountingSupplierBills, listAccountingSuppliers, payAccountingSupplierBill, receiveAccountingStock, reconcileAccountingStockAllocations, releaseAccountingStockHold, reverseAccountingStockMovement, listAccountingReceiptsPendingBill, setAccountingStockItemLotTracking, setAccountingStockItemShelfLife, traceAccountingStockLot } from './costs.controller';
import { validateReversal, validateStockHoldQuery, validateStockHoldRelease, validateStockItem, validateStockItemLotTracking, validateStockItemShelfLife, validateStockLotTrace, validateStockMovement, validateStockMovementQuery, validateStockReceipt, validateSupplier, validateSupplierBill, validateSupplierPayment } from './costs.validator';
import { disposeAccountingFixedAsset, listAccountingCostSchedules, postAccountingContractSchedule, postAccountingFixedAsset } from './schedules.controller';
import { validateAssetDisposal, validateContractSchedule, validateFixedAsset } from './schedules.validator';
import { getPayroll, postPayrollImport, previewPayroll, putCompensation } from './payroll.controller';
import { validateCompensation, validatePayrollImport, validatePayrollPreview } from './payroll.validator';
import { approveManualEntryRequest, getManualEntries, postManualEntry, postProcessorFee } from './manual-entries.controller';
import { validateManualEntry, validateManualEntryId, validateProcessorFee } from './manual-entries.validator';
import { importStatement, getStatements, getStatementLines, getMatchCandidates, matchStatementLine } from './bank-reconciliation.controller';
import { closePeriod, getPeriodCloseChecklist, reopenPeriod } from './period-close.controller';
import { validatePeriodMonth, validatePeriodMonthQuery, validatePeriodReopen } from './period-close.validator';
import { getFinancialStatement } from './financial-reports.controller';
import { validateFinancialReport } from './financial-reports.validator';
import { approveCostAllocationRequest, getCostAllocations, postCostAllocation } from './cost-allocations.controller';
import { validateCostAllocation, validateCostAllocationId } from './cost-allocations.validator';
const requireAccountingExport = (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) =>
  req.query.format === 'csv' ? requirePermission('accounting', 'export')(req, res, next) : next();

const router = Router({ caseSensitive: true });
router.use(authenticate);
router.get('/reports/:kind', requirePermission('accounting', 'read'), requireAccountingExport, validateFinancialReport, validateRequestWith(422), getFinancialStatement);
router.get('/cost-allocations', requirePermission('accounting', 'read'), getCostAllocations);
router.post('/cost-allocations', requirePermission('accounting', 'prepare'), validateCostAllocation, validateRequestWith(422), postCostAllocation);
router.post('/cost-allocations/:id/approve', requirePermission('accounting', 'approve'), validateCostAllocationId, validateRequestWith(422), approveCostAllocationRequest);
router.get('/periods/checklist', requirePermission('accounting', 'read'), validatePeriodMonthQuery, validateRequestWith(422), getPeriodCloseChecklist);
router.post('/periods/close', requirePermission('accounting', 'close'), validatePeriodMonth, validateRequestWith(422), closePeriod);
router.post('/periods/reopen', requireRoles(['owner']), requirePermission('accounting', 'reopen'), validatePeriodReopen, validateRequestWith(422), reopenPeriod);
router.get('/book', requireRoles(['owner']), requirePermission('accounting', 'read'), getBookSetup);
router.get('/accounts', requirePermission('accounting', 'read'), listAccountingAccounts);
router.post('/bank-statements/preview', requirePermission('accounting', 'prepare'), validateBankCsvPreview, validateRequestWith(422), previewBankStatementCsv);
router.get('/bank-statements', requirePermission('accounting', 'read'), getStatements);
router.post('/bank-statements', requirePermission('accounting', 'prepare'), validateBankStatementImport, validateRequestWith(422), importStatement);
router.get('/bank-statements/:id/lines', requirePermission('accounting', 'read'), validateBankStatementId, validateRequestWith(422), getStatementLines);
router.get('/bank-statement-lines/:id/candidates', requirePermission('accounting', 'read'), validateBankStatementId, validateRequestWith(422), getMatchCandidates);
router.post('/bank-statement-lines/:id/matches', requirePermission('accounting', 'reconcile'), validateBankStatementMatch, validateRequestWith(422), matchStatementLine);
router.post('/book', requireRoles(['owner']), requirePermission('accounting', 'setup'),
  validateBookSetup, validateRequestWith(422), createBookSetup);
router.put('/book/reminders', requireRoles(['owner']), requirePermission('accounting', 'setup'),
  validateBookReminders, validateRequestWith(422), updateBookReminders);
router.post('/openings', requireRoles(['owner']), requirePermission('accounting', 'setup'),
  validateOpening, validateRequestWith(422), activateOpening);
router.get('/events', requirePermission('accounting', 'read'), validateAccountingEventStatus, validateRequestWith(422), listAccountingEvents);
router.get('/allocations', requirePermission('accounting', 'read'), listPlanAllocations);
router.post('/events/:id/retry', requirePermission('accounting', 'reconcile'), validateAccountingEventId, validateRequestWith(422), retryAccountingEvent);
router.post('/treatment-plans/:planId/allocations', requirePermission('accounting', 'prepare'), validatePlanAllocation, validateRequestWith(422), preparePlanAllocation);
router.post('/allocations/:allocationId/approve', requirePermission('accounting', 'approve'), validatePlanAllocationId, validateRequestWith(422), approvePlanAllocation);
// Owner ruling of 2026-12-23 (#628): the Accountant reads stock and purchasing without the accounting book's own grants. The five
// read routes below accept the capability pair or `accounting:read`.
//
// The four writes below are #624's, and they are the reason that PR exists (079 WP-15 T098-02, OD-20): a clinic that bought inventory
// and not bookkeeping has stock and no chart of accounts, so a stock write that demanded `accounting:prepare` would make the one thing
// that clinic does every day impossible. They accept `accounting:prepare` or the capability that owns the record - `inventory:prepare`
// for stock, `procurement:prepare` for a supplier - and nothing wider: the payments, approvals and disbursements further down still
// ask for the accounting grants the Accountant does not hold.
router.get('/suppliers', requireAnyPermission(['accounting', 'read'], ['procurement', 'read']), listAccountingSuppliers);
router.post('/suppliers', requireAnyPermission(['accounting', 'prepare'], ['procurement', 'prepare']), validateSupplier, validateRequestWith(422), createAccountingSupplier);
router.get('/stock-balances', requireAnyPermission(['accounting', 'read'], ['inventory', 'read']), listAccountingStockBalances);
// 079 WP-16 T100-02: the allocation detail against the balance it belongs to. A read on purpose - a difference is a finding, and a route that
// corrected one would be the thing this query exists to catch.
router.get('/stock-allocations/reconciliation', requireAnyPermission(['accounting', 'read'], ['inventory', 'read']), reconcileAccountingStockAllocations);
router.get('/stock-items', requireAnyPermission(['accounting', 'read'], ['inventory', 'read']), listAccountingStockItems);
router.get('/stock-movements', requireAnyPermission(['accounting', 'read'], ['inventory', 'read']), validateStockMovementQuery, validateRequestWith(422), listAccountingStockMovements);
// 079 WP-16 T137-01: one lot's receipts, movements, shelves and holds across every branch it reached. A read for whoever may read stock, and read-only: it
// creates no recall, records no stage and writes nothing.
router.get('/stock-lots/:id/trace', requireAnyPermission(['accounting', 'read'], ['inventory', 'read']), validateStockLotTrace, validateRequestWith(422), traceAccountingStockLot);
router.post('/stock-items', requireAnyPermission(['accounting', 'prepare'], ['inventory', 'prepare']), validateStockItem, validateRequestWith(422), createAccountingStockItem);
// 079 WP-16 T103-01: the flag that makes a lot number and an expiry required on this item's receipts. It belongs to whoever receives stock, because it
// changes what receiving asks for, and it is a write because it changes what the next receipt must carry.
router.patch('/stock-items/:id/lot-tracking', requireAnyPermission(['accounting', 'prepare'], ['inventory', 'prepare']), validateStockItemLotTracking, validateRequestWith(422), setAccountingStockItemLotTracking);
// 079 WP-16 T103-02: the item's own minimum remaining shelf life. Same permission as the tracking flag, because both decide what receiving will accept, and a
// write because it changes what the next receipt has to meet.
router.patch('/stock-items/:id/shelf-life', requireAnyPermission(['accounting', 'prepare'], ['inventory', 'prepare']), validateStockItemShelfLife, validateRequestWith(422), setAccountingStockItemShelfLife);
router.post('/receipts', requireAnyPermission(['accounting', 'prepare'], ['inventory', 'prepare']), validateStockReceipt, validateRequestWith(422), receiveAccountingStock);
// 079 WP-16 T102-01: what the branch is holding and cannot use yet, and the act of releasing it. The list is a read for whoever may read stock; the
// release is a write for whoever may receive it, because letting stock become usable is the same decision as accepting it.
router.get('/stock-holds', requireAnyPermission(['accounting', 'read'], ['inventory', 'read']), validateStockHoldQuery, validateRequestWith(422), listAccountingStockHolds);
router.post('/stock-holds/:id/release', requireAnyPermission(['accounting', 'prepare'], ['inventory', 'prepare']), validateStockHoldRelease, validateRequestWith(422), releaseAccountingStockHold);
router.post('/stock-movements', requireAnyPermission(['accounting', 'prepare'], ['inventory', 'prepare']), validateStockMovement, validateRequestWith(422), createAccountingStockMovement);
// 079 (#927 follow-up): undo a mistaken movement. The reversal is a new movement that points at the one it undoes; the
// original is never edited or deleted, and a movement can be reversed once.
router.post('/stock-movements/:id/reversal', requireAnyPermission(['accounting', 'prepare'], ['inventory', 'prepare']), validateReversal, validateRequestWith(422), reverseAccountingStockMovement);
// #990: the receipts still waiting for a supplier bill, so the bill step survives a closed tab, a different person and the
// next morning. `pending_bill` is a quantity question - see listReceiptsPendingBill - and the route is read-only.
// The same pair as `/supplier-bills`, deliberately: the list exists to feed the bill screen, so whoever may read a bill must be
// able to see what still needs one. `accounting:read` alone would hand the Accountant a bills screen whose other half is missing.
router.get('/receipts', requireAnyPermission(['accounting', 'read'], ['procurement', 'read']), listAccountingReceiptsPendingBill);
router.get('/supplier-bills', requireAnyPermission(['accounting', 'read'], ['procurement', 'read']), listAccountingSupplierBills);
router.post('/supplier-bills', requirePermission('accounting', 'prepare'), validateSupplierBill, validateRequestWith(422), createAccountingSupplierBill);
router.post('/supplier-bills/:billId/payments', requirePermission('accounting', 'disburse'), validateSupplierPayment, validateRequestWith(422), payAccountingSupplierBill);
router.get('/cost-schedules', requirePermission('accounting', 'read'), listAccountingCostSchedules);
router.post('/cost-contracts', requirePermission('accounting', 'prepare'), validateContractSchedule, validateRequestWith(422), postAccountingContractSchedule);
router.post('/fixed-assets', requirePermission('accounting', 'prepare'), validateFixedAsset, validateRequestWith(422), postAccountingFixedAsset);
router.post('/fixed-assets/:assetId/disposal', requireRoles(['owner']), requirePermission('accounting', 'approve'),
  validateAssetDisposal, validateRequestWith(422), disposeAccountingFixedAsset);
router.get('/manual-entries', requirePermission('accounting', 'read'), getManualEntries);
router.post('/manual-entries', requirePermission('accounting', 'prepare'), validateManualEntry, validateRequestWith(422), postManualEntry);
router.post('/processor-fees', requirePermission('accounting', 'prepare'), validateProcessorFee, validateRequestWith(422), postProcessorFee);
router.post('/manual-entries/:entryId/approve', requirePermission('accounting', 'approve'), validateManualEntryId, validateRequestWith(422), approveManualEntryRequest);
router.get('/payroll', requirePermission('accounting_payroll', 'read'), getPayroll);
router.post('/payroll/compensation', requirePermission('accounting_payroll', 'prepare'), validateCompensation, validateRequestWith(422), putCompensation);
router.post('/payroll/imports/preview', requirePermission('accounting_payroll', 'prepare'), validatePayrollPreview, validateRequestWith(422), previewPayroll);
router.post('/payroll/imports', requirePermission('accounting_payroll', 'prepare'), validatePayrollImport, validateRequestWith(422), postPayrollImport);

export default router;
