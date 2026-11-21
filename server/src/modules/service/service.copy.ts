import { conflict } from '../../shared/errors';
import * as auditService from '../audit/audit.service';
import * as branchService from '../branch/branch.service';
import { copyPriceListIn } from './service.service';
import type { RequestMeta } from '../invoice/invoice.service';

/**
 * `POST /services/copy-from-branch` (Services Write; owner note 2026-11-12): fills the ACTIVE branch's price list from another branch of the
 * organisation. Insert-only by name — existing services, their prices and categories are never changed. Both branches must be ones the member
 * works in (a branch of another clinic, or one the member does not work in, is a 404). Self-audited with the count.
 */
export const copyFromBranch = async (
  from_branch_id: string,
  actor: { id: string; organization_id: string; branch_id: string },
  meta: RequestMeta
): Promise<{ added: number }> => {
  if (from_branch_id === actor.branch_id) throw conflict('service.copy_same_branch');
  await branchService.branchInScope(from_branch_id, actor);
  const added = await copyPriceListIn(from_branch_id, actor.branch_id, actor.organization_id);
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'create',
    entity_type: 'service',
    entity_id: actor.branch_id,
    description: `service.copy_from_branch:${added}`,
    changes: { from_branch_id: { before: null, after: from_branch_id }, added: { before: null, after: added } },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return { added };
};
