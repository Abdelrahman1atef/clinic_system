import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth.middleware';
import { errorResponse } from '../utils/response';
import * as entitlementService from '../modules/entitlement/entitlement.service';

/**
 * 028 (§25 P33): guards a sub-feature (e.g. `dental.perio.3d`). 403 `errors.feature_not_entitled` when the signed-in
 * user's organisation is not entitled to it. Routes still run `requirePermission` for the role grant.
 */
export const requireFeature = (key: string) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return errorResponse(res, 401, 'errors.unauthorized');
    }
    if (!(await entitlementService.hasFeature(req.user.organization_id, key))) {
      return errorResponse(res, 403, 'errors.feature_not_entitled', { code: 'feature_not_entitled' });
    }
    return next();
  };
};
