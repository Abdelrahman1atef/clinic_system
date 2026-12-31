import type { Request, Response } from 'express';
import * as service from './plan-usage.service';
import * as planStore from '../plan/store.service';
import { successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

/** `GET /plan` (Plan Read — Owner, Admin). */
export const get = async (req: Request, res: Response) => successResponse(res, await service.planUsage(currentUser(req).organization_id, req.t));

/**
 * `GET /plan/store` (Plan Read — Owner, Admin; 079 WP-24 T140-01): what the clinic may buy, in which state, the prerequisite standing in the way where
 * one is, and - where the clinic's own rights decide it - that a module is not for sale to it at all. The states come from the same resolver the request
 * path is refused by, so the store cannot offer something the API would deny.
 */
export const store = async (req: Request, res: Response) => successResponse(res, await planStore.storeFor(currentUser(req).organization_id));
