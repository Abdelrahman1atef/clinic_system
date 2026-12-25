import type { Response } from 'express';
import { currentUser, type AuthRequest } from '../../middleware/auth.middleware';
import { withRequestOrganization } from '../../config/db';
import { createdResponse, successResponse } from '../../utils/response';
import { forbidden, notFound } from '../../shared/errors';
import { barcodeBody, barcodeQuery, catalogCategoryBody, catalogItemBody } from './catalog.validator';
import { addBarcode, createCatalogCategory, createCatalogItem, findItemByBarcode, listBarcodes, listCatalogCategories, listCatalogItems } from './catalog.service';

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
