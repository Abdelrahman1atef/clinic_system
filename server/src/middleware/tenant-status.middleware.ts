import type { Request } from 'express';
import { isAllowedDuringDeletion, isReadLikeWrite, SAFE_METHODS } from '../config/tenant-status';
import { beingDeleted, canWrite, statusOf } from '../shared/tenant-status';

const API_PREFIX = '/api/v1';

/** The request path relative to `/api/v1`, no query. */
const pathOf = (req: Request): string => {
  const path = req.originalUrl.split('?')[0];
  return path.startsWith(API_PREFIX) ? path.slice(API_PREFIX.length) || '/' : path;
};

export interface TenantRefusal {
  status: number;
  key: string;
  /** Machine-readable, for the clinic app (it never compares translated text). */
  code: 'organization_read_only' | 'organization_cancelled' | 'organization_deleted' | 'organization_being_deleted';
}

/**
 * 027 (MVP v1.22 §25 P11–P12): what an organisation's status allows this authenticated request. Returns the refusal, or
 * null to continue. Reads always pass; a change passes only in `trialing | active | past_due`, or when it is one of
 * `READ_LIKE_WRITES`. A cancelled organisation also refuses anyone but its Owners (their sessions are revoked when it
 * is cancelled; this covers a token issued in the same instant). The status is cached for 60 seconds (P12).
 */
export const tenantRefusal = async (req: Request, user: { organization_id: string; roles?: string[] }): Promise<TenantRefusal | null> => {
  const status = await statusOf(user.organization_id);
  // 034 (§25 L10): nothing reaches a deleted organisation.
  if (status === 'deleted') return { status: 403, key: 'errors.organization_deleted', code: 'organization_deleted' };
  if (status === 'cancelled' && !(user.roles ?? []).includes('owner')) return { status: 403, key: 'errors.organization_cancelled', code: 'organization_cancelled' };
  if (SAFE_METHODS.includes(req.method.toUpperCase())) return null;
  // 034 (§25 L7, L9): while its content is being removed, a cancelled clinic takes no export, payment or request.
  if (status === 'cancelled' && !isAllowedDuringDeletion(req.method, pathOf(req)) && (await beingDeleted(user.organization_id))) {
    return { status: 409, key: 'errors.organization_being_deleted', code: 'organization_being_deleted' };
  }
  if (canWrite(status) || isReadLikeWrite(req.method, pathOf(req))) return null;
  return { status: 403, key: 'errors.organization_read_only', code: 'organization_read_only' };
};
