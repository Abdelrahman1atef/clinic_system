import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { withRequestOrganization } from '../../config/db';
import { allowedBranchIds } from '../branch/branch.service';
import { successResponse } from '../../utils/response';
import { createStockItem, createSupplier, issueSupplierBill, listStockBalances, listStockItems, listStockMovements, listSupplierBills, listSuppliers, receiveStock, reconcileStockAllocations, recordStockMovement, recordSupplierPayment, listReceiptsPendingBill, setStockItemLotTracking, setStockItemShelfLife } from './costs.service';
import { listOpenHolds, releaseHold } from './stock-availability';
import { traceStockLot } from './stock-lot-trace.service';
import { reversalBody, stockHoldQuery, stockItemBody, stockItemLotTrackingBody, stockItemShelfLifeBody, stockMovementBody, stockMovementQuery, stockReceiptBody, supplierBillBody, supplierBody, supplierPaymentBody } from './costs.validator';
import { reverseStockMovement } from './stock-reversal.service';
import { matchedData } from 'express-validator';
import { badRequest, forbidden } from '../../shared/errors';

const rejectSupport = (req: AuthRequest) => { if (req.supportSession) throw forbidden(); };

export async function createAccountingSupplier(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = supplierBody(req);
  return successResponse(res, await withRequestOrganization(organizationId, (tx) => createSupplier(tx, {
    organizationId, actorId, code: body.code, name: body.name, taxReference: body.tax_reference,
  })));
}

export async function listAccountingSuppliers(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, { items: await withRequestOrganization(organizationId, (tx) => listSuppliers(tx, organizationId)) });
}

export async function createAccountingStockItem(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = stockItemBody(req);
  return successResponse(res, await withRequestOrganization(organizationId, (tx) => createStockItem(tx, { organizationId, actorId, ...body })));
}

export async function listAccountingStockItems(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, { items: await withRequestOrganization(organizationId, (tx) => listStockItems(tx, organizationId)) });
}

/**
 * 079 WP-16 T103-01: switch lot tracking for one item. A decision about future receipts, so it answers with the flag and the untracked quantity it leaves alone.
 * `req.params.id` is typed `string | string[]`; a route param is always one string, and the guard keeps the compiler honest rather than casting.
 */
export async function setAccountingStockItemLotTracking(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = stockItemLotTrackingBody(req);
  const itemId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  return successResponse(res, await withRequestOrganization(organizationId, (tx) => setStockItemLotTracking(tx, {
    organizationId, actorId, itemId, tracksLots: body.tracks_lots,
  })));
}

/**
 * 079 WP-16 T103-02: set or clear the item's minimum remaining shelf life. It answers with the rule now in force, and changes nothing about the stock already
 * on the shelf. `req.params.id` is narrowed for the same reason as the tracking switch: a route param is one string.
 */
export async function setAccountingStockItemShelfLife(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = stockItemShelfLifeBody(req);
  const itemId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  return successResponse(res, await withRequestOrganization(organizationId, (tx) => setStockItemShelfLife(tx, {
    organizationId, actorId, itemId, minShelfLifeDays: body.min_shelf_life_days,
  })));
}

/**
 * 079 WP-16 T137-01: the read-only trace of one lot across every branch it reached. No recall is created and nothing is written - the trace is what a recall
 * will read, and the recall itself is blocked on a product decision.
 */
export async function traceAccountingStockLot(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  const lotId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  return successResponse(res, await withRequestOrganization(organizationId, (tx) => traceStockLot(tx, { organizationId, lotId,
    branchIds: allowedBranchIds() })));
}

export async function listAccountingStockBalances(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, { items: await withRequestOrganization(organizationId, (tx) => listStockBalances(tx, organizationId, allowedBranchIds())) });
}

export async function reconcileAccountingStockAllocations(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, await withRequestOrganization(organizationId, (tx) => reconcileStockAllocations(tx, organizationId, allowedBranchIds())));
}

export async function listAccountingStockMovements(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  const query = stockMovementQuery(req);
  const page = await withRequestOrganization(organizationId, (tx) => listStockMovements(tx, { organizationId,
    branchIds: allowedBranchIds(), branchId: query.branch_id, itemId: query.item_id, movementKind: query.movement_kind,
    skip: Number(query.skip ?? 0), take: Number(query.take ?? 25),
  }));
  return successResponse(res, page);
}

export async function receiveAccountingStock(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = stockReceiptBody(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim();
  if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  const received = await withRequestOrganization(organizationId, (tx) => receiveStock(tx, {
    organizationId, actorId, idempotencyKey, branchIds: allowedBranchIds(), body,
  }));
  return successResponse(res, { ...received, lines: received.lines.map((line) => ({ ...line,
    quantity_milli: line.quantity_milli.toString(), unit_cost_minor: line.unit_cost_minor.toString(), value_minor: line.value_minor.toString(),
  })) });
}

export async function createAccountingStockMovement(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = stockMovementBody(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim();
  if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  const movement = await withRequestOrganization(organizationId, (tx) => recordStockMovement(tx, {
    organizationId, actorId, idempotencyKey, branchIds: allowedBranchIds(), body,
  }));
  return successResponse(res, { ...movement, supplier_credit_minor: movement.supplier_credit_minor.toString(),
    supplier_tax_minor: movement.supplier_tax_minor.toString() });
}

/**
 * 079: undo a movement by writing the compensating one. The original is untouched, and a second reversal of the same
 * movement is refused by the unique index rather than by this handler.
 */
export async function reverseAccountingStockMovement(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = reversalBody(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim();
  if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  // Express 5 types a route parameter as `string | string[]`; this file reads every one of them the same way.
  const movementId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const movement = await withRequestOrganization(organizationId, (tx) => reverseStockMovement(tx, {
    organizationId, actorId, idempotencyKey, movementId, reason: body.reason,
  }));
  return successResponse(res, movement);
}

export async function createAccountingSupplierBill(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = supplierBillBody(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim();
  if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  const bill = await withRequestOrganization(organizationId, (tx) => issueSupplierBill(tx, {
    organizationId, actorId, idempotencyKey, branchIds: allowedBranchIds(), body,
  }));
  return successResponse(res, { ...bill, net_minor: bill.net_minor.toString(), tax_minor: bill.tax_minor.toString(),
    total_minor: bill.total_minor.toString(), lines: bill.lines.map((line) => ({ ...line,
      quantity_milli: line.quantity_milli.toString(), net_minor: line.net_minor.toString(), tax_minor: line.tax_minor.toString(),
    })) });
}

/** #990: what the bills card lists as waiting - see `listReceiptsPendingBill` for what "pending" means exactly. */
export async function listAccountingReceiptsPendingBill(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  const { items, total } = await withRequestOrganization(organizationId, (tx) => listReceiptsPendingBill(tx, {
    organizationId, branchIds: allowedBranchIds(),
  }));
  return successResponse(res, { items, total });
}

export async function listAccountingSupplierBills(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, { items: await withRequestOrganization(organizationId, (tx) => listSupplierBills(tx, {
    organizationId, branchIds: allowedBranchIds(),
  })) });
}

export async function payAccountingSupplierBill(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = supplierPaymentBody(req);
  const idempotencyKey = req.get('Idempotency-Key')?.trim();
  if (!idempotencyKey) throw badRequest('accounting.idempotency_key_required');
  const billId = Array.isArray(req.params.billId) ? req.params.billId[0] : req.params.billId;
  const payment = await withRequestOrganization(organizationId, (tx) => recordSupplierPayment(tx, {
    organizationId, actorId, billId, idempotencyKey, branchIds: allowedBranchIds(),
    amountMinor: BigInt(body.amount_minor), paymentMethod: body.payment_method, paidOn: body.paid_on,
  }));
  return successResponse(res, payment);
}

/**
 * 079 T102-01: the stock a branch is holding but cannot use yet, and the act of letting it go. Releasing does not move stock or change the balance - it
 * stops the quantity being held, which is the only thing that makes it available.
 */
export async function listAccountingStockHolds(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { organization_id: organizationId } = currentUser(req);
  const query = stockHoldQuery(req);
  // The caller's branch access, the same way the balance, movement and reconciliation reads take it: a member restricted to one branch does not read
  // another branch's holds by leaving the filter off, and naming a branch outside their access is refused rather than answered with nothing.
  const holds = await withRequestOrganization(organizationId, (tx) => listOpenHolds(tx, { organizationId, branchIds: allowedBranchIds(),
    branchId: query.branch_id, skip: Number(query.skip ?? 0), take: Number(query.take ?? 50) }));
  return successResponse(res, { holds: holds.map((hold) => ({ ...hold, quantity_milli: hold.quantity_milli.toString() })) });
}

export async function releaseAccountingStockHold(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const holdId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const released = await withRequestOrganization(organizationId, (tx) => releaseHold(tx, { organizationId, actorId,
    holdId, branchIds: allowedBranchIds() }));
  return successResponse(res, { ...released, quantity_milli: released.quantity_milli.toString() });
}
