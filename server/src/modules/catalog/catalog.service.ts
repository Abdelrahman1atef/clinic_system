import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { recordWithin } from '../audit/audit.service';
import * as repository from './catalog.repository';

/**
 * 079 WP-16 T099-01 (G57, FR-058): the catalogue behind the stock book.
 *
 * A catalogue row belongs to the organisation, not to a book, so a clinic that bought inventory and not bookkeeping can name an item at all - the book's own
 * item (AccountingStockItem) is an instance of it and points at it. The book item keeps its own id as the catalogue row's id, the same rule the migration
 * backfilled with, so anything that already holds an item id names the catalogue row too.
 */
export type CatalogItemInput = {
  organizationId: string;
  sku: string;
  name: string;
  nameAr?: string | null;
  baseUnit: string;
  categoryId?: string | null;
  /** The user making the request. Optional because `createStockItem` creates the catalogue row as part of its own action and records that one. */
  actorId?: string;
};

export type CatalogCategoryInput = { organizationId: string; name: string; nameAr: string; sortOrder?: number; actorId?: string };

/** The catalogue row for an item. An id is passed when the caller already has the book item's id and wants the two to agree. */
export async function createCatalogItem(tx: Prisma.TransactionClient, input: CatalogItemInput, id: string = randomUUID()) {
  // A SKU identifies one item in one clinic's catalogue; a second row with the same one is a mistake, not a variant.
  if (await repository.findItemBySku(tx, input.organizationId, input.sku)) throw conflict('inventory_catalog.sku_taken');
  const row = await repository.insertItem(tx, {
    id,
    organization_id: input.organizationId,
    category_id: input.categoryId ?? null,
    sku: input.sku,
    name: input.name,
    name_ar: input.nameAr ?? null,
    base_unit: input.baseUnit,
  });
  if (input.actorId) {
    await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'catalog_item',
      entity_id: row.id, description: `create catalog item ${row.sku}`, changes: { sku: { before: null, after: row.sku } } });
  }
  return row;
}

export const listCatalogItems = (tx: Prisma.TransactionClient, organizationId: string) => repository.listItems(tx, organizationId);

export async function createCatalogCategory(tx: Prisma.TransactionClient, input: CatalogCategoryInput) {
  const row = await repository.insertCategory(tx, {
    organization_id: input.organizationId,
    name: input.name,
    name_ar: input.nameAr,
    sort_order: input.sortOrder ?? 0,
  });
  if (input.actorId) {
    await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'catalog_category',
      entity_id: row.id, description: `create catalog category ${row.name}`, changes: { name: { before: null, after: row.name } } });
  }
  return row;
}

export const listCatalogCategories = (tx: Prisma.TransactionClient, organizationId: string) => repository.listCategories(tx, organizationId);

/**
 * 079 WP-16 T099-02 (G57, FR-059): the barcodes an item is scanned by.
 *
 * A barcode resolves to exactly one item in one clinic. Re-adding the same barcode to the same item is a no-op rather than a refusal - a scanner or an import
 * retries, and the retry is the same fact said twice - while a barcode already on a different item is refused, because a scanner would otherwise pick
 * whichever row it found first.
 */
export type BarcodeInput = { organizationId: string; catalogItemId: string; barcode: string; actorId?: string };

export async function addBarcode(tx: Prisma.TransactionClient, input: BarcodeInput) {
  if (!(await repository.findItemById(tx, input.organizationId, input.catalogItemId))) throw notFound('inventory_catalog.item_not_found');
  const existing = await repository.findBarcode(tx, input.organizationId, input.barcode);
  if (existing) {
    if (existing.catalog_item_id === input.catalogItemId) return existing;
    throw conflict('inventory_catalog.barcode_taken');
  }
  const row = await repository.insertBarcode(tx, { organization_id: input.organizationId, catalog_item_id: input.catalogItemId, barcode: input.barcode });
  if (input.actorId) {
    await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'catalog_item_barcode',
      entity_id: row.id, description: `add barcode ${row.barcode}`, changes: { barcode: { before: null, after: row.barcode } } });
  }
  return row;
}

export const listBarcodes = (tx: Prisma.TransactionClient, organizationId: string, catalogItemId: string) =>
  repository.listBarcodesForItem(tx, organizationId, catalogItemId);

/** The item a scanned barcode names, or null: the scanner path reads this, so it answers with the item and not with the barcode row. */
export async function findItemByBarcode(tx: Prisma.TransactionClient, organizationId: string, barcode: string) {
  const row = await repository.findBarcode(tx, organizationId, barcode);
  return row ? repository.findItemById(tx, organizationId, row.catalog_item_id) : null;
}
