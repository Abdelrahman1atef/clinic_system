import type { Prisma } from '@prisma/client';
import { AppError, conflict, notFound, validationError } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as branchRepository from './branch.repository';
import * as entitlementService from '../entitlement/entitlement.service';
import * as limitService from '../limit/limit.service';
import { BRANCH_CREATE_FIELDS, BRANCH_UPDATABLE_FIELDS } from './branch.constants';

/** 028 (`org.multibranch`): without the module an organisation keeps one active branch. */
const assertSecondBranchAllowed = async (organization_id: string) => {
  if ((await branchRepository.countActive(organization_id)) < 1) return;
  if (!(await entitlementService.hasModule(organization_id, 'org.multibranch'))) throw new AppError(403, 'errors.module_not_entitled', { code: 'module_not_entitled' });
};

/** Branches are created inside the caller's organisation; the first one becomes the main branch (spec §5 rules 1–2). */
export const createBranch = async (body: Record<string, unknown>, organization_id: string) => {
  const data = pick(body, BRANCH_CREATE_FIELDS) as Prisma.BranchUncheckedCreateInput;
  data.organization_id = organization_id;
  const duplicate = await branchRepository.findByOrgAndCode(organization_id, data.code);
  if (duplicate) throw conflict('errors.branch_code_taken');
  if (data.status !== 'inactive') await assertSecondBranchAllowed(organization_id);
  const isFirst = (await branchRepository.countByOrganization(organization_id)) === 0;
  if (isFirst) data.is_main = true;
  // 028 (P36): an active branch counts against the plan.
  const needs = [{ kind: 'branches' as const, add: data.status === 'inactive' ? 0 : 1 }];
  return limitService.guard(organization_id, needs, async () => {
    if (data.is_main && !isFirst) {
      const created = await branchRepository.create({ ...data, is_main: false });
      return branchRepository.promoteToMain(organization_id, created.id, {});
    }
    return branchRepository.create(data);
  });
};

export const listBranches = (organization_id: string) => branchRepository.findMany(organization_id);

/** Tenant isolation: a branch of another organisation looks like a 404. */
export const getBranch = async (id: string, organization_id: string) => {
  const branch = await branchRepository.findById(id, organization_id);
  if (!branch) throw notFound('errors.branch_not_found');
  return branch;
};

/** The caller a client-supplied branch id is checked against (the signed-in user's organisation and branch). */
export interface BranchActor {
  organization_id: string;
  branch_id: string;
}

/**
 * Tenant isolation for a branch id the client names as a filter (a query parameter or a search body): none means the
 * caller's own branch; a branch of another organisation answers 404 `errors.branch_not_found`, as `getBranch` does.
 */
export const branchInScope = async (requested: string | null | undefined, actor: BranchActor): Promise<string> => {
  if (!requested || requested === actor.branch_id) return actor.branch_id;
  await getBranch(requested, actor.organization_id);
  return requested;
};

/**
 * Tenant isolation for a branch id a write stores (a body field): a branch of another organisation is a field error on
 * `branch_id` (400, `errors.branch_not_found`), the answer patient registration gives.
 */
export const assertBranchField = async (branch_id: unknown, organization_id: string): Promise<void> => {
  if (typeof branch_id !== 'string') return;
  if (!(await branchRepository.findById(branch_id, organization_id))) throw validationError([{ field: 'branch_id', key: 'errors.branch_not_found' }]);
};

export const updateBranch = async (id: string, body: Record<string, unknown>, organization_id: string) => {
  const existing = await getBranch(id, organization_id);
  const data = pick(body, BRANCH_UPDATABLE_FIELDS) as Prisma.BranchUncheckedUpdateInput;
  if (typeof data.code === 'string' && data.code !== existing.code) {
    const duplicate = await branchRepository.findByOrgAndCode(existing.organization_id, data.code);
    if (duplicate) throw conflict('errors.branch_code_taken');
  }
  const reactivating = data.status === 'active' && existing.status !== 'active';
  if (reactivating) await assertSecondBranchAllowed(existing.organization_id);
  if (data.is_main === false && existing.is_main) {
    // Spec §5 rule 2: the organisation always keeps one main branch.
    if ((await branchRepository.countMainBranches(existing.organization_id, id)) === 0) throw conflict('errors.main_branch_required');
  }
  // 028 (P36): reactivating a branch counts against the plan.
  return limitService.guard(existing.organization_id, [{ kind: 'branches', add: reactivating ? 1 : 0 }], () =>
    data.is_main === true && !existing.is_main ? branchRepository.promoteToMain(existing.organization_id, id, data) : branchRepository.update(id, data)
  );
};

/** Spec §5 rule 3: soft delete, refused while the branch still has active patients or upcoming appointments. */
export const deleteBranch = async (id: string, organization_id: string) => {
  const existing = await getBranch(id, organization_id);
  if ((await branchRepository.countActiveUsage(id)) > 0) throw conflict('errors.branch_in_use');
  if (existing.is_main && (await branchRepository.countMainBranches(existing.organization_id, id)) === 0) {
    throw conflict('errors.main_branch_required');
  }
  return branchRepository.softDelete(id);
};
