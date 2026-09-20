import { Request, Response, NextFunction } from 'express';
import { errorResponse } from '../utils/response';

/**
 * Refuses every caller with the standard 403 envelope.
 * Used for routes that exist in the API contract but must stay closed until
 * role-based permissions (feature 002) can guard them properly.
 */
export const denyAll = (_req: Request, res: Response, _next: NextFunction) => {
  return errorResponse(res, 403, 'errors.forbidden');
};
