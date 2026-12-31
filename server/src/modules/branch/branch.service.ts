import type { Prisma } from '@prisma/client';
import { AppError, conflict, notFound, validationError } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { currentBranchAccess, type BranchAccess } from '../../shared/request-context';
import { nowInZone, parseDate } from '../../shared/time';
import * as branchRepository from './branch.repository';
import * as providerRepository from '../provider/provider.repository';
import * as entitlementService from '../entitlement/entitlement.service';
import { WITHHELD_MESSAGES } from '../entitlement/entitlement.service';
import * as limitService from '../limit/limit.service';
import { BRANCH_CREATE_FIELDS, BRANCH_PRINTED_IDENTITY_FIELDS, BRANCH_UPDATABLE_FIELDS } from './branch.constants';
import { ensureDefaults as ensureWarehouseDefaults } from '../warehouse/warehouse.service';
import { copyPriceListToNewBranch } from '../service/service.service';

/**
 * 028 (`org.multibranch`), 079 WP-12 T078-01: the reason a clinic may not open another active branch, or null when it may.
 *
 * One function behind both answers, so the refusal a write throws and the eligibility the branch screen reads before it offers the
 * form can never disagree: the first branch is always allowed, and after it the module decides, naming plan, specialty or a switch
 * (#115) rather than always the plan.
 */
export const secondBranchWithheldReason = async (organization_id: string): Promise<entitlementService.WithheldReason | null> => {
  if ((await branchRepository.countActive(organization_id)) < 1) return null;
  return entitlementService.withheldReason(organization_id, 'org.multibranch');
};

/**
 * #1196: a cleared printed-identity field is stored as NULL. An empty string would pass `optionalString` and land in the column, so "is this set?"
 * would read true while the document falls back to the organisation - the row and the paper would disagree.
 */
const blankAsNull = <T extends Record<string, unknown>>(data: T): T => {
  for (const field of BRANCH_PRINTED_IDENTITY_FIELDS) if (data[field] === '') data[field] = null;
  return data;
};

/** What the branch screen asks before it shows the form: can this clinic open another branch, and if not, why not. */
export const branchCreationEligibility = async (organization_id: string) => {
  const reason = await secondBranchWithheldReason(organization_id);
  return { can_create: reason === null, reason };
};

const assertSecondBranchAllowed = async (organization_id: string) => {
  const reason = await secondBranchWithheldReason(organization_id);
  if (reason) throw new AppError(403, WITHHELD_MESSAGES[reason].message, { code: 'module_not_entitled', cause: reason });
};

/** Branches are created inside the caller's organisation; the first one becomes the main branch (spec §5 rules 1–2). */
export const createBranch = async (body: Record<string, unknown>, organization_id: string) => {
  const data = blankAsNull(pick(body, BRANCH_CREATE_FIELDS) as Prisma.BranchUncheckedCreateInput);
  data.organization_id = organization_id;
  const duplicate = await branchRepository.findByOrgAndCode(organization_id, data.code);
  if (duplicate) throw conflict('errors.branch_code_taken');
  if (data.status !== 'inactive') await assertSecondBranchAllowed(organization_id);
  // 028 (P36): an active branch counts against the plan. Rule 48 seeds it in the same write so a copy failure leaves no branch behind.
  const needs = [{ kind: 'branches' as const, add: data.status === 'inactive' ? 0 : 1 }];
  return limitService.guard(organization_id, needs, () => branchRepository.transaction(async (tx) => {
    const isFirst = (await branchRepository.countByOrganization(organization_id, tx)) === 0;
    const promote = !isFirst && data.is_main === true;
    const branch = await branchRepository.create({ ...data, is_main: isFirst }, tx);
    const created = promote ? await branchRepository.promoteToMainWithin(tx, organization_id, branch.id, {}) : branch;
    if (!isFirst) await copyPriceListToNewBranch(created.id, organization_id, tx);
    // 079 WP-16 T100-01: every branch keeps stock somewhere, so its default warehouse and location are created in the same transaction as the
    // branch itself. The migration backfilled the branches that already existed; this is the path for the ones created after it.
    await ensureWarehouseDefaults(organization_id, created.id, tx);
    return created;
  }));
};

/** 047 (MVP v1.45 §6 rule 35): a member limited to their branches lists those (every branch picker follows). */
export const listBranches = async (organization_id: string) => {
  const branches = await branchRepository.findMany(organization_id);
  const allowed = allowedBranchIds();
  return allowed ? branches.filter((b) => allowed.includes(b.id)) : branches;
};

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
  // 047 (MVP v1.45 §6 rule 35): a branch the member does not work in reads as another clinic's.
  if (!worksIn(requested)) throw notFound('errors.branch_not_found');
  return requested;
};

// ---- 047 (MVP v1.45 §6 rule 35; audit 2026-10-25 TEN-02): branch access ----------------------------------------------

/** The owner's note of 2026-11-13: a visit or booking names only a provider who works in its branch (default, assigned, or an all-branches role). */
export const providerWorksIn = (user_id: string, organization_id: string, branch_id: string): Promise<boolean> =>
  providerRepository.providerWorksIn(user_id, organization_id, branch_id);

/** Whether the signed-in member works in `branch_id` (always true outside a staff request, and with `branches:access_all`). */
export const worksIn = (branch_id: string): boolean => {
  const access = currentBranchAccess();
  return !access || access.allowed === 'all' || access.allowed.includes(branch_id);
};

/**
 * The branches a work list may show the member: `undefined` = every branch (no limit); else their branches. A list that
 * already narrows to one branch (`branchInScope`) needs nothing more.
 */
export const allowedBranchIds = (): readonly string[] | undefined => {
  const access = currentBranchAccess();
  return !access || access.allowed === 'all' ? undefined : access.allowed;
};

/**
 * The request's branch access: the member's branches (read now — a change by an admin applies at once) and the active
 * one — `requested` (the `X-Branch-Id` header) when they may work there, else their default (a switcher left on a branch
 * that was taken away falls back quietly; nothing of that branch is answered).
 */
export const resolveBranchAccess = async (user: { id: string; organization_id: string; branch_id: string }, requested: string | undefined): Promise<BranchAccess> => {
  const [member, all] = await Promise.all([branchRepository.findMemberBranches(user.id, user.organization_id), branchRepository.holdsAllBranches(user.id)]);
  const fallback = member?.branch_id ?? user.branch_id;
  const own = [...new Set([fallback, ...(member?.branches ?? []).map((b) => b.branch_id)])];
  let active = fallback;
  if (requested && requested !== fallback) {
    const usable = all ? !!(await branchRepository.findById(requested, user.organization_id)) : own.includes(requested);
    if (usable) active = requested;
  }
  return { active, allowed: all ? 'all' : own };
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
  const data = blankAsNull(pick(body, BRANCH_UPDATABLE_FIELDS) as Prisma.BranchUncheckedUpdateInput);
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
  // Audit G12: "upcoming" starts at the clinic's today, not the UTC day.
  const timezone = (await branchRepository.findOrganizationTimezone(organization_id))?.timezone ?? 'UTC';
  if ((await branchRepository.countActiveUsage(id, parseDate(nowInZone(timezone).date))) > 0) throw conflict('errors.branch_in_use');
  if (existing.is_main && (await branchRepository.countMainBranches(existing.organization_id, id)) === 0) {
    throw conflict('errors.main_branch_required');
  }
  return branchRepository.softDelete(id);
};

/** 047 (MVP v1.45 §6 rule 35): the branches the member may switch to — every active branch with `branches:access_all`. */
export const memberBranchList = async (user: { id: string; organization_id: string; branch_id: string }) => {
  const access = await resolveBranchAccess(user, undefined);
  const branches = (await branchRepository.findMany(user.organization_id)).filter((b) => b.status === 'active' || b.id === user.branch_id);
  const mine = access.allowed === 'all' ? branches : branches.filter((b) => (access.allowed as readonly string[]).includes(b.id));
  return mine.map((b) => ({ id: b.id, name: b.name, name_ar: b.name_ar ?? null, is_main: b.is_main }));
};

/**
 * 047 (MVP v1.45 §6 rule 35): the branches a member works in, set by Users Write — at least one, all of the clinic (400 on
 * `branch_ids` otherwise), the default among them (422 `user.default_branch_missing`).
 */
export const checkMemberBranches = async (organization_id: string, branch_ids: readonly string[], default_branch_id: string): Promise<string[]> => {
  const ids = [...new Set(branch_ids)];
  if (ids.length === 0) throw validationError([{ field: 'branch_ids', key: 'validation.required' }]);
  for (const id of ids) {
    if (!(await branchRepository.findById(id, organization_id))) throw validationError([{ field: 'branch_ids', key: 'errors.branch_not_found' }]);
  }
  if (!ids.includes(default_branch_id)) throw new AppError(422, 'user.default_branch_missing', [{ field: 'branch_id', key: 'user.default_branch_missing' }]);
  return ids;
};

/** Writes a member's branches checked by `checkMemberBranches` (the caller checks before its own write). 064: with the staff code of each branch. */
export const setMemberBranches = (user_id: string, branch_ids: readonly string[], staff_codes?: ReadonlyMap<string, string | null>) =>
  branchRepository.setMemberBranches(user_id, branch_ids, staff_codes);

/** 047 (MVP v1.45 §6 rule 35): the members of a branch — assigned to it, or with it as their default (a notice "to the branch"). */
export const branchMemberIds = (branch_id: string) => branchRepository.findBranchMemberIds(branch_id);
