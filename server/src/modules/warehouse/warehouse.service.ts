import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import * as auditService from '../audit/audit.service';
import * as repo from './warehouse.repository';

/**
 * 079 WP-16 T100-01 (G58, FR-060, INV-01): a branch holds warehouses, a warehouse holds storage locations, and stock says where it is.
 *
 * Two rules live here rather than in the database, and both are deliberate:
 *
 *  - **One default warehouse per branch, one default location per warehouse.** The flag is what a caller omits when it names no place, and the
 *    previous default is cleared in the same transaction that sets the new one. A partial unique index (`WHERE is_default`) would say this in the
 *    database, but it is a predicate Prisma cannot declare, and an index the schema cannot express is a difference `check-schema-drift` reports
 *    on every future migration - the drift baseline is a pin, not a bucket. The service is the enforcement, and `tests/warehouses` proves it
 *    rather than leaving a reader to assume it.
 *  - **A code is unique where it is spoken.** A warehouse code inside its branch, a location code inside its warehouse: two branches may both
 *    have a MAIN store, which is the point of scoping it that way. The unique indexes in the migration carry that shape; the service turns the
 *    collision into a 409 with a key the client can translate.
 *
 * Nothing here touches the branch balance. The balance stays the quantity and the valuation (master §14.2); T101 owns the allocation writes and
 * the reconciliation that proves location totals equal the branch balance. This task builds the places those writes will name.
 */
export interface Actor { id: string; organization_id: string }
export interface RequestMeta { ip_address: string | null; user_agent: string | null }

const WAREHOUSE = 'warehouse';
const LOCATION = 'storage_location';

export interface WarehouseInput { branch_id: string; code: string; name: string; name_ar?: string | null; is_default?: boolean }
export interface LocationInput { warehouse_id: string; code: string; name: string; name_ar?: string | null; is_default?: boolean }

const audit = (actor: Actor, meta: RequestMeta, action: 'create' | 'update' | 'delete', entity_type: string, id: string, branch_id: string | null, changes: Record<string, { before: unknown; after: unknown }>) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id,
    user_id: actor.id,
    action,
    entity_type,
    entity_id: id,
    description: auditService.describe(action, entity_type, id),
    changes,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

const present = (row: { id: string; branch_id: string; code: string; name: string; name_ar: string | null; is_default: boolean; is_active: boolean }) =>
  ({ id: row.id, branch_id: row.branch_id, code: row.code, name: row.name, name_ar: row.name_ar, is_default: row.is_default, is_active: row.is_active });

const presentLocation = (row: { id: string; warehouse_id: string; code: string; name: string; name_ar: string | null; is_default: boolean; is_active: boolean }) =>
  ({ id: row.id, warehouse_id: row.warehouse_id, code: row.code, name: row.name, name_ar: row.name_ar, is_default: row.is_default, is_active: row.is_active });

export const list = async (actor: Actor, branch_id?: string) => {
  if (branch_id && !(await repo.branchExists(branch_id, actor.organization_id))) throw notFound('errors.branch_not_found');
  const rows = await repo.listWarehouses(actor.organization_id, branch_id);
  return { items: rows.map((row) => ({ ...present(row), location_count: row._count.locations })) };
};

export const create = async (input: WarehouseInput, actor: Actor, meta: RequestMeta) => {
  if (!(await repo.branchExists(input.branch_id, actor.organization_id))) throw notFound('errors.branch_not_found');
  if (await repo.warehouseCodeTaken(input.branch_id, input.code, actor.organization_id)) throw conflict('errors.warehouse_code_taken');

  // A first warehouse is the default whether or not the caller said so: a branch with one store and no default would leave T101's allocations
  // with nowhere to land, and the alternative - a branch with a default that is not its only store - has no meaning.
  //
  // The rule spans three statements - is this the branch's first, clear the previous default, insert - and every one of them can interleave with
  // another create. Two concurrent creates that both ask to be the default both read "no default", both clear nothing and both insert, leaving two
  // defaults; a create racing a set-default leaves two as well, because that path's lock only excludes other lock-takers. So the create takes the
  // same per-branch lock and does its work in the same transaction, which is what this comment and the migration both say the rule is.
  const { row, isDefault } = await repo.transaction(async (tx) => {
    await repo.lockDefaultScope(`warehouse-default:${input.branch_id}`, tx);
    const first = (await repo.countWarehouses(input.branch_id, actor.organization_id, tx)) === 0;
    const isDefault = input.is_default === true || first;
    if (isDefault) await repo.clearWarehouseDefaults(actor.organization_id, input.branch_id, undefined, tx);
    const row = await repo.createWarehouse(
      {
        organization_id: actor.organization_id,
        branch_id: input.branch_id,
        code: input.code,
        name: input.name,
        name_ar: input.name_ar ?? null,
        is_default: isDefault,
      },
      tx
    );
    return { row, isDefault };
  });
  await audit(actor, meta, 'create', WAREHOUSE, row.id, row.branch_id, {
    code: { before: null, after: row.code },
    name: { before: null, after: row.name },
    branch_id: { before: null, after: row.branch_id },
    is_default: { before: null, after: isDefault },
  });
  return present(row);
};

export const setDefault = async (id: string, actor: Actor, meta: RequestMeta) => {
  const before = await repo.findWarehouse(id, actor.organization_id);
  if (!before) throw notFound('errors.warehouse_not_found');
  // Clear and set are two statements, and a second transaction can interleave between them: two concurrent calls would each clear what it saw and
  // each set its own, leaving two defaults - the state the rule exists to prevent. The advisory lock is per branch, so branches stay parallel.
  const row = await repo.transaction(async (tx) => {
    await repo.lockDefaultScope(`warehouse-default:${before.branch_id}`, tx);
    await repo.clearWarehouseDefaults(actor.organization_id, before.branch_id, id, tx);
    return repo.updateWarehouse(id, { is_default: true }, tx);
  });
  await audit(actor, meta, 'update', WAREHOUSE, row.id, row.branch_id, { is_default: { before: before.is_default, after: true } });
  return present(row);
};

export const update = async (id: string, input: { name?: string; name_ar?: string | null; is_active?: boolean }, actor: Actor, meta: RequestMeta) => {
  const before = await repo.findWarehouse(id, actor.organization_id);
  if (!before) throw notFound('errors.warehouse_not_found');
  const changes: Record<string, { before: unknown; after: unknown }> = {};
  for (const key of ['name', 'name_ar', 'is_active'] as const) {
    if (input[key] !== undefined && input[key] !== before[key]) changes[key] = { before: before[key], after: input[key] };
  }
  const row = await repo.updateWarehouse(id, { ...input });
  if (Object.keys(changes).length > 0) await audit(actor, meta, 'update', WAREHOUSE, row.id, row.branch_id, changes);
  return present(row);
};

export const listLocationsIn = async (warehouse_id: string, actor: Actor) => {
  const warehouse = await repo.findWarehouse(warehouse_id, actor.organization_id);
  if (!warehouse) throw notFound('errors.warehouse_not_found');
  return { items: (await repo.listLocations(actor.organization_id, warehouse_id)).map(presentLocation) };
};

export const createLocation = async (input: LocationInput, actor: Actor, meta: RequestMeta) => {
  const warehouse = await repo.findWarehouse(input.warehouse_id, actor.organization_id);
  if (!warehouse) throw notFound('errors.warehouse_not_found');
  if (await repo.locationCodeTaken(input.warehouse_id, input.code, actor.organization_id)) throw conflict('errors.storage_location_code_taken');

  // The same rule as the warehouse, and the same race: the first location of a warehouse is its default, because a movement that names only the
  // warehouse has to land somewhere and "nowhere in particular" is not a place. Count, clear and insert are one transaction under the warehouse's
  // own per-scope lock, so two concurrent creates cannot both be the default and a reader never sees the gap between clearing and setting.
  const { row, isDefault } = await repo.transaction(async (tx) => {
    await repo.lockDefaultScope(`location-default:${input.warehouse_id}`, tx);
    const first = (await repo.countLocations(input.warehouse_id, actor.organization_id, tx)) === 0;
    const isDefault = input.is_default === true || first;
    if (isDefault) await repo.clearLocationDefaults(actor.organization_id, input.warehouse_id, undefined, tx);
    const row = await repo.createLocation(
      {
        organization_id: actor.organization_id,
        warehouse_id: input.warehouse_id,
        code: input.code,
        name: input.name,
        name_ar: input.name_ar ?? null,
        is_default: isDefault,
      },
      tx
    );
    return { row, isDefault };
  });
  await audit(actor, meta, 'create', LOCATION, row.id, warehouse.branch_id, {
    code: { before: null, after: row.code },
    name: { before: null, after: row.name },
    warehouse_id: { before: null, after: row.warehouse_id },
    is_default: { before: null, after: isDefault },
  });
  return presentLocation(row);
};

export const setDefaultLocation = async (id: string, actor: Actor, meta: RequestMeta) => {
  const before = await repo.findLocation(id, actor.organization_id);
  if (!before) throw notFound('errors.storage_location_not_found');
  const warehouse = await repo.findWarehouse(before.warehouse_id, actor.organization_id);
  const row = await repo.transaction(async (tx) => {
    await repo.lockDefaultScope(`location-default:${before.warehouse_id}`, tx);
    await repo.clearLocationDefaults(actor.organization_id, before.warehouse_id, id, tx);
    return repo.updateLocation(id, { is_default: true }, tx);
  });
  await audit(actor, meta, 'update', LOCATION, row.id, warehouse?.branch_id ?? null, { is_default: { before: before.is_default, after: true } });
  return presentLocation(row);
};

/**
 * The default every branch needs before stock can be allocated into it. Called from the branch-creation path inside its own transaction, so a
 * branch and its store land together; the migration runs the same shape for the branches that already existed when this table was created.
 * Idempotent: a branch that already has a warehouse gets nothing.
 */
export const ensureDefaults = async (organization_id: string, branch_id: string, c?: Prisma.TransactionClient) => {
  if ((await repo.countWarehouses(branch_id, organization_id, c)) > 0) return;
  const warehouse = await repo.createWarehouse(
    { organization_id, branch_id, code: 'MAIN', name: 'Main store', is_default: true },
    c
  );
  await repo.createLocation({ organization_id, warehouse_id: warehouse.id, code: 'DEFAULT', name: 'Default location', is_default: true }, c);
};
