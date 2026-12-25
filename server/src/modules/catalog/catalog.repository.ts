// 079 WP-16 T099-01: every Prisma call the catalogue makes. The service above holds the rule; this holds the query.
import type { Prisma } from '@prisma/client';

export const findItemBySku = (tx: Prisma.TransactionClient, organizationId: string, sku: string) =>
  tx.catalogItem.findFirst({ where: { organization_id: organizationId, sku }, select: { id: true } });

export const insertItem = (tx: Prisma.TransactionClient, data: Prisma.CatalogItemUncheckedCreateInput) => tx.catalogItem.create({ data });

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

export const insertBarcode = (tx: Prisma.TransactionClient, data: Prisma.CatalogItemBarcodeUncheckedCreateInput) => tx.catalogItemBarcode.create({ data });

export const listBarcodesForItem = (tx: Prisma.TransactionClient, organizationId: string, catalogItemId: string) =>
  tx.catalogItemBarcode.findMany({
    where: { organization_id: organizationId, catalog_item_id: catalogItemId },
    select: { id: true, barcode: true },
    orderBy: { barcode: 'asc' },
    take: 200,
  });
