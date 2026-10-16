import type { Request, Response } from 'express';
import * as service from './plan-usage.service';
import { successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

/** `GET /plan` (Plan Read — Owner, Admin). */
export const get = async (req: Request, res: Response) => successResponse(res, await service.planUsage(currentUser(req).organization_id, req.t));
