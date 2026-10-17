import type { Request } from 'express';
import { isCsvExport, READ_ONLY_ALLOWED_WRITES, SUPPORT_SESSION_DENY_LIST } from '../config/support-session';
import { SAFE_METHODS } from '../config/tenant-status';

const API_PREFIX = '/api/v1';

/** The request path relative to `/api/v1`, no query. */
const pathOf = (req: Request): string => {
  const path = req.originalUrl.split('?')[0].replace(/\/+$/, '') || '/';
  return path.startsWith(API_PREFIX) ? path.slice(API_PREFIX.length) || '/' : path;
};

export interface SupportRefusal {
  status: number;
  key: string;
}

/**
 * 028 (MVP v1.23 section 25 P49, research R6): what a support session may not do. Returns the refusal, or null to continue.
 * Every session is refused the deny list (`config/support-session.ts`: password, user and role changes, second factors,
 * channels, the Support access page, exports and imports, campaigns - and any `?format=csv` read); a read-only session is
 * additionally refused every write except ending itself. `authenticate` calls this right after the status checks.
 */
export const supportRefusal = (req: Request, readOnly: boolean): SupportRefusal | null => {
  const method = req.method.toUpperCase();
  const path = pathOf(req);
  if (isCsvExport(req.query) || SUPPORT_SESSION_DENY_LIST.some((rule) => (rule.methods === null || rule.methods.includes(method)) && rule.pattern.test(path))) {
    // Ending itself is never a "denied" action.
    if (!READ_ONLY_ALLOWED_WRITES.includes(`${method} ${path}`)) return { status: 403, key: 'errors.support_session_forbidden' };
  }
  if (readOnly && !SAFE_METHODS.includes(method) && !READ_ONLY_ALLOWED_WRITES.includes(`${method} ${path}`)) {
    return { status: 403, key: 'errors.support_session_read_only' };
  }
  return null;
};
