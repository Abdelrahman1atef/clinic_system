import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { AppError, badRequest, conflict, notFound } from '../../shared/errors';
import { BASE_RATIO, convertMilli, isValidRatio, normalizeUnitName } from '../../shared/unit-conversion';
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
  /** 079 WP-16 T103-02: the item's minimum remaining shelf life in days, or null for no rule. */
  minShelfLifeDays?: number | null;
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
    base_unit: normalizeUnitName(input.baseUnit),
    min_shelf_life_days: input.minShelfLifeDays ?? null,
  });
  if (!row) throw conflict('inventory_catalog.sku_taken');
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
  const held = () => repository.findBarcode(tx, input.organizationId, input.barcode);
  const existing = await held();
  const row = existing ? null : await repository.insertBarcode(tx, { organization_id: input.organizationId, catalog_item_id: input.catalogItemId, barcode: input.barcode });
  if (!row) {
    // Held before this add, or claimed by one that overlapped it (#746): the same answer either way, read from the row that holds it.
    const holder = existing ?? (await held());
    if (holder?.catalog_item_id === input.catalogItemId) return holder;
    throw conflict('inventory_catalog.barcode_taken');
  }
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

/**
 * 079 WP-16 T099-03 (G57 G71, FR-059, INV-10): the units an item is bought and consumed in.
 *
 * An item is counted in one base unit - the `base_unit` its catalogue row names - and every other unit is a row here saying exactly how much of that base it
 * is: `numerator / denominator`, both integers. The base unit itself gets no row, because it is the anchor the rest are measured against; naming a second
 * unit after it is refused, not silently allowed to shadow it.
 *
 * Two refusals, and they are different things. A unit the item does not have is `unit_not_found` - there is nothing to convert through. A quantity that
 * would not come out whole in the target unit is `conversion_lossy`: 10 tablets is one strip, but 1 tablet is a tenth of a strip and a tenth of a strip is
 * not a number of milli-strips the books can hold, so the answer is a refusal rather than a rounded count that reconciles against nothing.
 */
export type UnitInput = {
  organizationId: string;
  catalogItemId: string;
  name: string;
  nameAr?: string | null;
  /** Either role may be left out: the validator asks for at least one, and the table refuses a row with neither. */
  isPurchase?: boolean;
  isConsumption?: boolean;
  numerator: bigint;
  denominator: bigint;
  actorId?: string;
};

/** A unit row with its ratio written as strings: BigInt does not survive JSON, and a ratio is read as a number by whoever converts with it. */
const presentUnit = <T extends { numerator: bigint; denominator: bigint }>(row: T) => ({ ...row, numerator: row.numerator.toString(), denominator: row.denominator.toString() });

export async function addUnit(tx: Prisma.TransactionClient, input: UnitInput) {
  const item = await repository.findItemById(tx, input.organizationId, input.catalogItemId);
  if (!item) throw notFound('inventory_catalog.item_not_found');
  const name = normalizeUnitName(input.name);
  if (name === item.base_unit) throw conflict('inventory_catalog.unit_is_base');
  if (!isValidRatio({ numerator: input.numerator, denominator: input.denominator })) throw badRequest('inventory_catalog.unit_ratio_invalid');
  if (await repository.findUnitByName(tx, input.organizationId, input.catalogItemId, name)) throw conflict('inventory_catalog.unit_taken');
  const row = await repository.insertUnit(tx, {
    organization_id: input.organizationId,
    catalog_item_id: input.catalogItemId,
    name,
    name_ar: input.nameAr ?? null,
    is_purchase: input.isPurchase === true,
    is_consumption: input.isConsumption === true,
    numerator: input.numerator,
    denominator: input.denominator,
  });
  if (!row) throw conflict('inventory_catalog.unit_taken');
  if (input.actorId) {
    await recordWithin(tx, { organization_id: input.organizationId, user_id: input.actorId, action: 'create', entity_type: 'catalog_item_unit',
      entity_id: row.id, description: `add unit ${row.name} to ${item.sku}`,
      changes: { ratio: { before: null, after: `${row.numerator}/${row.denominator}` } } });
  }
  return presentUnit(row);
}

export async function listUnits(tx: Prisma.TransactionClient, organizationId: string, catalogItemId: string) {
  if (!(await repository.findItemById(tx, organizationId, catalogItemId))) throw notFound('inventory_catalog.item_not_found');
  return (await repository.listUnitsForItem(tx, organizationId, catalogItemId)).map(presentUnit);
}

/** The ratio a unit name means for one item: the base unit is 1/1, anything else is the row the clinic added, and an unknown name is a refusal. */
const ratioOf = async (tx: Prisma.TransactionClient, organizationId: string, catalogItemId: string, baseUnit: string, name: string) => {
  if (normalizeUnitName(name) === baseUnit) return BASE_RATIO;
  const row = await repository.findUnitForItem(tx, organizationId, catalogItemId, normalizeUnitName(name));
  if (!row) throw notFound('inventory_catalog.unit_not_found');
  return { numerator: row.numerator, denominator: row.denominator };
};

export type ConversionInput = { organizationId: string; catalogItemId: string; from: string; to: string; quantityMilli: bigint };

/** One quantity in one of the item's units, answered in another - exactly, or with the refusal that names the two units it cannot bridge. */
export async function convertQuantity(tx: Prisma.TransactionClient, input: ConversionInput) {
  const item = await repository.findItemById(tx, input.organizationId, input.catalogItemId);
  if (!item) throw notFound('inventory_catalog.item_not_found');
  const from = await ratioOf(tx, input.organizationId, input.catalogItemId, item.base_unit, input.from);
  const to = await ratioOf(tx, input.organizationId, input.catalogItemId, item.base_unit, input.to);
  const converted = convertMilli(input.quantityMilli, from, to);
  if (converted === null) throw new AppError(422, 'inventory_catalog.conversion_lossy', undefined, { from: input.from, to: input.to });
  return { quantity_milli: converted.toString(), unit: normalizeUnitName(input.to) };
}
