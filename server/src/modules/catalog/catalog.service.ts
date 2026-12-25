import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { conflict } from '../../shared/errors';

/**
 * 079 WP-16 T099-01 (G57, FR-058): the catalogue behind the stock book.
 *
 * A catalogue row belongs to the organisation, not to a book, so a clinic that bought inventory and not bookkeeping can name an item at all - the book's own
 * item (`AccountingStockItem`) is an instance of it and points at it. The book item keeps its own id as the catalogue row's id, the same rule the migration
 * backfilled with, so anything that already holds an item id names the catalogue row too.
 */
export type CatalogItemInput = {
  organizationId: string;
  sku: string;
  name: string;
  nameAr?: string | null;
  baseUnit: string;
  categoryId?: string | null;
};

export type CatalogCategoryInput = { organizationId: string; name: string; nameAr: string; sortOrder?: number };

/** The catalogue row for an item. `id` is passed when the caller already has the book item's id and wants the two to agree. */
export async function createCatalogItem(tx: Prisma.TransactionClient, input: CatalogItemInput, id: string = randomUUID()) {
  const taken = await tx.catalogItem.findFirst({ where: { organization_id: input.organizationId, sku: input.sku }, select: { id: true } });
  // A SKU identifies one item in one clinic's catalogue; a second row with the same one is a mistake, not a variant.
  if (taken) throw conflict('catalog.sku_taken');
  return tx.catalogItem.create({ data: {
    id,
    organization_id: input.organizationId,
    category_id: input.categoryId ?? null,
    sku: input.sku,
    name: input.name,
    name_ar: input.nameAr ?? null,
    base_unit: input.baseUnit,
  } });
}

export async function listCatalogItems(tx: Prisma.TransactionClient, organizationId: string) {
  return tx.catalogItem.findMany({
    where: { organization_id: organizationId },
    select: { id: true, sku: true, name: true, name_ar: true, base_unit: true, active: true, category_id: true },
    orderBy: { sku: 'asc' },
    take: 1000,
  });
}

export async function createCatalogCategory(tx: Prisma.TransactionClient, input: CatalogCategoryInput) {
  return tx.catalogCategory.create({ data: {
    organization_id: input.organizationId,
    name: input.name,
    name_ar: input.nameAr,
    sort_order: input.sortOrder ?? 0,
  } });
}

export async function listCatalogCategories(tx: Prisma.TransactionClient, organizationId: string) {
  return tx.catalogCategory.findMany({
    where: { organization_id: organizationId, is_active: true },
    select: { id: true, name: true, name_ar: true, sort_order: true },
    orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
    take: 500,
  });
}
