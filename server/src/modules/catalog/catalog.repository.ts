// 079 WP-16 T099-01: every Prisma call the catalogue makes. The service above holds the rule; this holds the query.
import type { Prisma } from '@prisma/client';

export const findItemBySku = (tx: Prisma.TransactionClient, organizationId: string, sku: string) =>
  tx.catalogItem.findFirst({ where: { organization_id: organizationId, sku }, select: { id: true } });

/** Answers `null` when another request claimed the SKU a moment earlier (#930), for the reason `insertBarcode` gives. The id is always a fresh one, so the SKU is the only key it can lose on. */
export const insertItem = async (tx: Prisma.TransactionClient, data: Prisma.CatalogItemCreateManyInput) => {
  const [created] = await tx.catalogItem.createManyAndReturn({ data: [data], skipDuplicates: true });
  return created ?? null;
};

export const listItems = (tx: Prisma.TransactionClient, organizationId: string) =>
  tx.catalogItem.findMany({
    where: { organization_id: organizationId },
    select: { id: true, sku: true, name: true, name_ar: true, base_unit: true, active: true, category_id: true },
    orderBy: { sku: 'asc' },
    take: 1000,
  });

export const insertCategory = (tx: Prisma.TransactionClient, data: Prisma.CatalogCategoryUncheckedCreateInput) => tx.catalogCategory.create({ data });

export const listCategories = (tx: Prisma.TransactionClient, organizationId: string) =>
  tx.catalogCategory.findMany({
    where: { organization_id: organizationId, is_active: true },
    select: { id: true, name: true, name_ar: true, sort_order: true },
    orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
    take: 500,
  });

export const findItemById = (tx: Prisma.TransactionClient, organizationId: string, id: string) =>
  tx.catalogItem.findFirst({ where: { organization_id: organizationId, id }, select: { id: true, sku: true, name: true, name_ar: true, base_unit: true, active: true, category_id: true } });

export const findBarcode = (tx: Prisma.TransactionClient, organizationId: string, barcode: string) =>
  tx.catalogItemBarcode.findFirst({ where: { organization_id: organizationId, barcode }, select: { id: true, catalog_item_id: true, barcode: true } });

/**
 * Answers `null` when another request stored this barcode a moment earlier (#746). The insert is told to do nothing on a duplicate rather than caught failing:
 * a statement that fails ends the transaction, and the caller's next read with it.
 */
export const insertBarcode = async (tx: Prisma.TransactionClient, data: Prisma.CatalogItemBarcodeCreateManyInput) => {
  const [created] = await tx.catalogItemBarcode.createManyAndReturn({ data: [data], skipDuplicates: true });
  return created ?? null;
};

export const listBarcodesForItem = (tx: Prisma.TransactionClient, organizationId: string, catalogItemId: string) =>
  tx.catalogItemBarcode.findMany({
    where: { organization_id: organizationId, catalog_item_id: catalogItemId },
    select: { id: true, barcode: true },
    orderBy: { barcode: 'asc' },
    take: 200,
  });

// 079 WP-16 T099-03: the units an item is bought and consumed in, with the integer ratio each one holds to the item's base unit.
export const findUnitByName = (tx: Prisma.TransactionClient, organizationId: string, catalogItemId: string, name: string) =>
  tx.catalogItemUnit.findFirst({ where: { organization_id: organizationId, catalog_item_id: catalogItemId, name }, select: { id: true } });

/** Answers `null` when another request added a unit of this name to the item a moment earlier (#930), for the reason `insertBarcode` gives. */
export const insertUnit = async (tx: Prisma.TransactionClient, data: Prisma.CatalogItemUnitCreateManyInput) => {
  const [created] = await tx.catalogItemUnit.createManyAndReturn({ data: [data], skipDuplicates: true });
  return created ?? null;
};

export const listUnitsForItem = (tx: Prisma.TransactionClient, organizationId: string, catalogItemId: string) =>
  tx.catalogItemUnit.findMany({
    where: { organization_id: organizationId, catalog_item_id: catalogItemId },
    select: { id: true, name: true, name_ar: true, is_purchase: true, is_consumption: true, numerator: true, denominator: true },
    orderBy: { name: 'asc' },
    take: 200,
  });

export const findUnitForItem = (tx: Prisma.TransactionClient, organizationId: string, catalogItemId: string, name: string) =>
  tx.catalogItemUnit.findFirst({
    where: { organization_id: organizationId, catalog_item_id: catalogItemId, name },
    select: { id: true, name: true, numerator: true, denominator: true },
  });
