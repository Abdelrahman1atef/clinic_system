import type { NextFunction, Response } from 'express';
import { errorResponse } from '../utils/response';
import * as platformAuthService from '../modules/platform-auth/platform-auth.service';
import type { PlatformRequest } from './platform-auth.middleware';

/** 027 (MVP v1.22 §25 P5): sensitive actions need a code entered within the last five minutes (`POST /auth/step-up`). */
export const requireStepUp = async (req: PlatformRequest, res: Response, next: NextFunction) => {
  if (!req.platformAdmin) return errorResponse(res, 401, 'errors.platform_unauthorized');
  try {
    if (await platformAuthService.hasStepUp(req.platformAdmin.sid)) return next();
  } catch {
    return errorResponse(res, 503, 'errors.service_unavailable');
  }
  // `error.code` lets the console recognise the prompt without comparing translated text.
  return errorResponse(res, 403, 'errors.step_up_required', { code: 'step_up_required' });
};
