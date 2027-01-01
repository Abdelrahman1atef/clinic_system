import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { withRequestOrganization } from '../../config/db';
import { createdResponse, successResponse } from '../../utils/response';
import { forbidden, notFound } from '../../shared/errors';
import { barcodeBody, barcodeQuery, catalogCategoryBody, catalogItemBody, convertQuery, unitBody } from './catalog.validator';
import { addBarcode, addUnit, convertQuantity, createCatalogCategory, createCatalogItem, findItemByBarcode, listBarcodes, listCatalogCategories, listCatalogItems, listUnits } from './catalog.service';

// A support session sees a clinic's screens but does not write its catalogue: the same rule the stock writes follow.
const rejectSupport = (req: AuthRequest) => { if (req.supportSession) throw forbidden(); };

export async function list(req: AuthRequest, res: Response) {
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, { items: await withRequestOrganization(organizationId, (tx) => listCatalogItems(tx, organizationId)) });
}

export async function create(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = catalogItemBody(req);
  const row = await withRequestOrganization(organizationId, (tx) => createCatalogItem(tx, {
    organizationId, actorId, sku: body.sku, name: body.name, nameAr: body.name_ar ?? null, baseUnit: body.base_unit, categoryId: body.category_id ?? null,
    minShelfLifeDays: body.min_shelf_life_days ?? null,
  }));
  return createdResponse(res, row);
}

export async function listCategories(req: AuthRequest, res: Response) {
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, { categories: await withRequestOrganization(organizationId, (tx) => listCatalogCategories(tx, organizationId)) });
}

export async function createCategory(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = catalogCategoryBody(req);
  const row = await withRequestOrganization(organizationId, (tx) => createCatalogCategory(tx, {
    organizationId, actorId, name: body.name, nameAr: body.name_ar, sortOrder: body.sort_order,
  }));
  return createdResponse(res, row);
}

export async function addItemBarcode(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const { barcode } = barcodeBody(req);
  const row = await withRequestOrganization(organizationId, (tx) => addBarcode(tx, { organizationId, catalogItemId: req.params.id as string, barcode, actorId }));
  return createdResponse(res, row);
}

export async function listItemBarcodes(req: AuthRequest, res: Response) {
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, { barcodes: await withRequestOrganization(organizationId, (tx) => listBarcodes(tx, organizationId, req.params.id as string)) });
}

/** The scanner path: a barcode in, the item out. A code this clinic does not have is a 404 with its own key, not an empty body. */
export async function lookupByBarcode(req: AuthRequest, res: Response) {
  const { organization_id: organizationId } = currentUser(req);
  const { code } = barcodeQuery(req);
  const item = await withRequestOrganization(organizationId, (tx) => findItemByBarcode(tx, organizationId, code));
  if (!item) throw notFound('inventory_catalog.barcode_not_found');
  return successResponse(res, item);
}

export async function listItemUnits(req: AuthRequest, res: Response) {
  const { organization_id: organizationId } = currentUser(req);
  return successResponse(res, { units: await withRequestOrganization(organizationId, (tx) => listUnits(tx, organizationId, req.params.id as string)) });
}

export async function addItemUnit(req: AuthRequest, res: Response) {
  rejectSupport(req);
  const { id: actorId, organization_id: organizationId } = currentUser(req);
  const body = unitBody(req);
  const row = await withRequestOrganization(organizationId, (tx) => addUnit(tx, {
    organizationId, catalogItemId: req.params.id as string, name: body.name, nameAr: body.name_ar ?? null,
    isPurchase: body.is_purchase === true, isConsumption: body.is_consumption === true,
    numerator: BigInt(body.numerator), denominator: BigInt(body.denominator ?? '1'), actorId,
  }));
  return createdResponse(res, row);
}

/** One quantity of the item in one unit, answered in another: exact, or a refusal that names the two units. */
export async function convertUnits(req: AuthRequest, res: Response) {
  const { organization_id: organizationId } = currentUser(req);
  const query = convertQuery(req);
  const result = await withRequestOrganization(organizationId, (tx) => convertQuantity(tx, {
    organizationId, catalogItemId: query.item_id, from: query.from, to: query.to, quantityMilli: BigInt(query.quantity_milli),
  }));
  return successResponse(res, result);
}
