import { setActiveBranchHeader } from '../api/client';
import type { AuthUser } from '../api/auth';

/**
 * 047 (MVP v1.45 §6 rule 35): the branch a member is working in. The account's `branch_id` is their default; the header's
 * switcher picks another of `branches` for this browser (a front-desk computer stays on its branch). The API reads it from
 * the `X-Branch-Id` header and falls back to the default when the member no longer works there.
 */
const storageKey = (userId: string) => `clinic.active_branch:${userId}`;

const readStored = (userId: string): string | null => {
  try {
    return localStorage.getItem(storageKey(userId));
  } catch {
    return null;
  }
};

/** A signed-in user as the app holds it: `branch_id` = the active branch, `default_branch_id` = the account's default. */
export const withActiveBranch = (user: AuthUser): AuthUser => {
  const default_branch_id = user.default_branch_id ?? user.branch_id;
  const stored = readStored(user.id);
  const active = stored && user.branches?.some((b) => b.id === stored) ? stored : default_branch_id;
  setActiveBranchHeader(active === default_branch_id ? null : active);
  return { ...user, default_branch_id, branch_id: active };
};

/** The switcher's choice: remembered in this browser and sent with every request from now on. */
export const chooseActiveBranch = (user: AuthUser, branchId: string): Partial<AuthUser> => {
  const default_branch_id = user.default_branch_id ?? user.branch_id;
  try {
    if (branchId === default_branch_id) localStorage.removeItem(storageKey(user.id));
    else localStorage.setItem(storageKey(user.id), branchId);
  } catch {
    /* the choice still holds for this tab */
  }
  setActiveBranchHeader(branchId === default_branch_id ? null : branchId);
  return { branch_id: branchId, default_branch_id };
};
