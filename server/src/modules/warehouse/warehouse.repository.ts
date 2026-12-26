// 079 WP-16 T100-01: warehouses and storage locations are tenant rows like every other clinic table, so they go through the request's own
// client (`db`) and the tenant policy applies. No bypass: nothing about a shelf is cross-organisation.
//
// Every function takes an optional client, because the branch-creation path calls two of them inside its own transaction: a branch and its
// default store must land together or not at all, and a second connection inside that transaction would be a different transaction.
import type { Prisma, PrismaClient } from '@prisma/client';
import db from '../../config/db';

type Client = Prisma.TransactionClient;
const client = (c?: Client): Client => c ?? (db as unknown as PrismaClient);

export const listWarehouses = (organization_id: string, branch_id?: string) =>
  client().warehouse.findMany({
    where: { organization_id, ...(branch_id ? { branch_id } : {}) },
    orderBy: [{ branch_id: 'asc' }, { code: 'asc' }],
    select: {
      id: true, branch_id: true, code: true, name: true, name_ar: true, is_default: true, is_active: true,
      _count: { select: { locations: true } },
    },
  });

export const findWarehouse = (id: string, organization_id: string) =>
  client().warehouse.findFirst({
    where: { id, organization_id },
    select: { id: true, organization_id: true, branch_id: true, code: true, name: true, name_ar: true, is_default: true, is_active: true },
  });

export const warehouseCodeTaken = async (branch_id: string, code: string, organization_id: string, exceptId?: string): Promise<boolean> =>
  (await client().warehouse.count({ where: { branch_id, code, organization_id, ...(exceptId ? { id: { not: exceptId } } : {}) } })) > 0;

export const branchExists = async (branch_id: string, organization_id: string): Promise<boolean> =>
  (await client().branch.count({ where: { id: branch_id, organization_id } })) > 0;

export const createWarehouse = (data: Prisma.WarehouseUncheckedCreateInput, c?: Client) => client(c).warehouse.create({ data });

export const updateWarehouse = (id: string, data: Prisma.WarehouseUncheckedUpdateInput, c?: Client) => client(c).warehouse.update({ where: { id }, data });

/**
 * The previous default is cleared in the same transaction that sets the new one - under the branch's advisory lock, so two concurrent swaps queue
 * instead of interleaving - so a reader sees the old default until the swap commits and never sees none.
 */
export const clearWarehouseDefaults = (organization_id: string, branch_id: string, exceptId?: string, c?: Client) =>
  client(c).warehouse.updateMany({ where: { organization_id, branch_id, is_default: true, ...(exceptId ? { id: { not: exceptId } } : {}) }, data: { is_default: false } });

export const listLocations = (organization_id: string, warehouse_id: string) =>
  client().storageLocation.findMany({
    where: { organization_id, warehouse_id },
    orderBy: [{ code: 'asc' }],
    select: { id: true, warehouse_id: true, code: true, name: true, name_ar: true, is_default: true, is_active: true },
  });

export const findLocation = (id: string, organization_id: string) =>
  client().storageLocation.findFirst({
    where: { id, organization_id },
    select: { id: true, organization_id: true, warehouse_id: true, code: true, name: true, name_ar: true, is_default: true, is_active: true },
  });

export const locationCodeTaken = async (warehouse_id: string, code: string, organization_id: string, exceptId?: string): Promise<boolean> =>
  (await client().storageLocation.count({ where: { warehouse_id, code, organization_id, ...(exceptId ? { id: { not: exceptId } } : {}) } })) > 0;

export const createLocation = (data: Prisma.StorageLocationUncheckedCreateInput, c?: Client) => client(c).storageLocation.create({ data });

export const updateLocation = (id: string, data: Prisma.StorageLocationUncheckedUpdateInput, c?: Client) => client(c).storageLocation.update({ where: { id }, data });

export const clearLocationDefaults = (organization_id: string, warehouse_id: string, exceptId?: string, c?: Client) =>
  client(c).storageLocation.updateMany({ where: { organization_id, warehouse_id, is_default: true, ...(exceptId ? { id: { not: exceptId } } : {}) }, data: { is_default: false } });

export const countWarehouses = async (branch_id: string, organization_id: string, c?: Client): Promise<number> =>
  client(c).warehouse.count({ where: { branch_id, organization_id } });

export const countLocations = async (warehouse_id: string, organization_id: string, c?: Client): Promise<number> =>
  client(c).storageLocation.count({ where: { warehouse_id, organization_id } });

/**
 * The default rule is two statements - clear the others, set this one - and two statements are only atomic together if a second transaction
 * cannot interleave between them. A per-key advisory lock is what makes that true without a table lock: the key is the branch (or the warehouse
 * for a location), so two administrators moving the default in *different* branches still run in parallel, and two moving it in the same branch
 * queue. The lock is transaction-scoped, so it is released by commit or rollback and cannot leak on a thrown error.
 */
export const lockDefaultScope = (key: string, c: Client) => c.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;

export const transaction = <T>(run: (tx: Client) => Promise<T>): Promise<T> => db.$transaction(run);
