import type { NextFunction, Request, Response } from 'express';
import type { PlatformRole } from '@prisma/client';
import { errorResponse } from '../utils/response';
import { logger } from '../config/logger';
import { loadOrganizationContext, setContextOperator } from '../shared/request-context';
import * as platformAuthService from '../modules/platform-auth/platform-auth.service';
import * as adminRepository from '../modules/platform-admin/platform-admin.repository';

export interface PlatformActor {
  id: string;
  name: string;
  email: string;
  /** The role read from the database on this request, so a role change applies at once. */
  role: PlatformRole;
  sid: string;
}

export interface PlatformRequest extends Request {
  platformAdmin?: PlatformActor;
}

/**
 * 027 (R5): requires `Authorization: Bearer <platform token>` — signed with `PLATFORM_JWT_SECRET`, audience `platform`.
 * A clinic token fails the signature and the audience check alike (401 `errors.platform_unauthorized`, no
 * distinguishing detail). Beyond the token: the administrator must still be active, no revocation may postdate the
 * token, and the session must not have been idle for 15 minutes (the idle marker is touched on every request).
 */
export const authenticatePlatform = async (req: PlatformRequest, res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return errorResponse(res, 401, 'errors.platform_unauthorized');
  const claims = platformAuthService.verifyAccessToken(header.slice('Bearer '.length).trim());
  if (!claims) return errorResponse(res, 401, 'errors.platform_unauthorized');

  try {
    const revokedAt = await platformAuthService.accessRevokedBefore(claims.sub);
    if (revokedAt !== null && claims.iat_ms < revokedAt) return errorResponse(res, 401, 'errors.platform_unauthorized');
    if (!(await platformAuthService.touchSession(claims.sid))) return errorResponse(res, 401, 'errors.platform_session_idle');
    const admin = await adminRepository.findById(claims.sub);
    if (!admin || admin.status !== 'active') return errorResponse(res, 401, 'errors.platform_unauthorized');
    req.platformAdmin = { id: admin.id, name: admin.name, email: admin.email, role: admin.role, sid: claims.sid };
    // 029 (R5): every later line of this request carries `operator_id`.
    setContextOperator(admin.id);
    // 045 (§12 rule 36): under /tenants/:id, a clinic amount is in that clinic's currency digits — read once signed in.
    await loadOrganizationContext();
    return next();
  } catch (err) {
    logger.warn('Platform authentication could not complete', { error: (err as Error).message });
    return errorResponse(res, 503, 'errors.service_unavailable');
  }
};

/** Narrow helper for controllers: the signed-in platform administrator (routes always run `authenticatePlatform` first). */
export const currentAdmin = (req: Request): PlatformActor => {
  const admin = (req as PlatformRequest).platformAdmin;
  if (!admin) throw Object.assign(new Error('errors.platform_unauthorized'), { status: 401 });
  return admin;
};
