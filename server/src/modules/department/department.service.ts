import { AppError, conflict, notFound } from '../../shared/errors';
import * as auditService from '../audit/audit.service';
import * as repo from './department.repository';

/**
 * 079 WP-12 T080-01 (G44, FR-040): departments group staff, services and cost allocation inside one branch.
 *
 * Two refusals carry the isolation story, and both are cross-branch leaks rather than validation niceties: a person may
 * only join a department of a branch they work in, and a department may only offer a service of its own branch. Neither is
 * expressible as a foreign key, so both are refused here, in a sentence the caller can act on.
 *
 * Nothing clinical lives here, and accounting's `department` dimension stays free-form: whether a department may own a
 * chart, a room or a schedule is open in `spec.md` §9, and a cost dimension pointed at this table is T080's own later child.
 */
export interface Actor { id: string; organization_id: string }
export interface RequestMeta { ip_address: string | null; user_agent: string | null }

const ENTITY = 'department';

export interface DepartmentInput { branch_id: string; name: string; name_ar?: string | null; status?: 'active' | 'inactive' }

const present = (row: { id: string; branch_id: string; name: string; name_ar: string | null; status: string }) =>
  ({ id: row.id, branch_id: row.branch_id, name: row.name, name_ar: row.name_ar, status: row.status });

const audit = (actor: Actor, meta: RequestMeta, action: 'create' | 'update' | 'delete', id: string, branch_id: string, changes: Record<string, { before: unknown; after: unknown }>) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id,
    user_id: actor.id,
    action,
    entity_type: ENTITY,
    entity_id: id,
    description: auditService.describe(action, ENTITY, id),
    changes,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

const departmentOrThrow = async (id: string, organization_id: string) => {
  const row = await repo.find(id, organization_id);
  if (!row) throw notFound('errors.department_not_found');
  return row;
};

export const list = async (actor: Actor, branch_id?: string) => {
  if (branch_id && !(await repo.branchExists(branch_id, actor.organization_id))) throw notFound('errors.branch_not_found');
  const rows = await repo.list(actor.organization_id, branch_id);
  return { items: rows.map((row) => ({ ...present(row), member_count: row._count.members, service_count: row._count.services })) };
};

export const get = async (id: string, actor: Actor) => {
  const row = await departmentOrThrow(id, actor.organization_id);
  return { ...present(row), member_ids: row.members.map((m) => m.user_id), service_ids: row.services.map((s) => s.service_id) };
};

export const create = async (input: DepartmentInput, actor: Actor, meta: RequestMeta) => {
  if (!(await repo.branchExists(input.branch_id, actor.organization_id))) throw notFound('errors.branch_not_found');
  if (await repo.nameTaken(input.branch_id, input.name)) throw conflict('errors.department_name_taken');
  const row = await repo.create({
    organization_id: actor.organization_id,
    branch_id: input.branch_id,
    name: input.name,
    name_ar: input.name_ar ?? null,
    status: input.status ?? 'active',
  });
  await audit(actor, meta, 'create', row.id, row.branch_id, {
    name: { before: null, after: row.name },
    branch_id: { before: null, after: row.branch_id },
  });
  return present(row);
};

export const update = async (id: string, input: Partial<Omit<DepartmentInput, 'branch_id'>>, actor: Actor, meta: RequestMeta) => {
  const before = await departmentOrThrow(id, actor.organization_id);
  // A department never changes branch: the column decides which branch it belongs to, and moving one would carry every
  // membership and service with it while their own branch checks still named the old branch.
  if (input.name && input.name !== before.name && (await repo.nameTaken(before.branch_id, input.name, id))) {
    throw conflict('errors.department_name_taken');
  }
  const row = await repo.update(id, {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.name_ar !== undefined ? { name_ar: input.name_ar } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
  });
  await audit(actor, meta, 'update', id, before.branch_id, {
    name: { before: before.name, after: row.name },
    status: { before: before.status, after: row.status },
  });
  return present(row);
};

export const remove = async (id: string, actor: Actor, meta: RequestMeta) => {
  const before = await departmentOrThrow(id, actor.organization_id);
  await repo.remove(id);
  await audit(actor, meta, 'delete', id, before.branch_id, { name: { before: before.name, after: null } });
  return { id };
};

/** A person may hold two departments in one branch, but only in a branch they work in. */
export const addMember = async (id: string, user_id: string, actor: Actor, meta: RequestMeta) => {
  const department = await departmentOrThrow(id, actor.organization_id);
  if (!(await repo.userWorksInBranch(user_id, department.branch_id, actor.organization_id))) {
    throw new AppError(422, 'errors.department_member_not_in_branch', [{ field: 'user_id', key: 'errors.department_member_not_in_branch' }]);
  }
  await repo.addMember(actor.organization_id, id, user_id);
  await audit(actor, meta, 'update', id, department.branch_id, { members: { before: null, after: user_id } });
  return get(id, actor);
};

export const removeMember = async (id: string, user_id: string, actor: Actor, meta: RequestMeta) => {
  const department = await departmentOrThrow(id, actor.organization_id);
  await repo.removeMember(id, user_id);
  await audit(actor, meta, 'update', id, department.branch_id, { members: { before: user_id, after: null } });
  return get(id, actor);
};

/** A service is branch-scoped, so a department may only offer one of its own branch's services. */
export const addService = async (id: string, service_id: string, actor: Actor, meta: RequestMeta) => {
  const department = await departmentOrThrow(id, actor.organization_id);
  if (!(await repo.serviceInBranch(service_id, department.branch_id, actor.organization_id))) {
    throw new AppError(422, 'errors.department_service_other_branch', [{ field: 'service_id', key: 'errors.department_service_other_branch' }]);
  }
  await repo.addService(actor.organization_id, id, service_id);
  await audit(actor, meta, 'update', id, department.branch_id, { services: { before: null, after: service_id } });
  return get(id, actor);
};

export const removeService = async (id: string, service_id: string, actor: Actor, meta: RequestMeta) => {
  const department = await departmentOrThrow(id, actor.organization_id);
  await repo.removeService(id, service_id);
  await audit(actor, meta, 'update', id, department.branch_id, { services: { before: service_id, after: null } });
  return get(id, actor);
};
