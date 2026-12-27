import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import { successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import * as service from './device.service';

/** 079 WP-04 T132-01: the Owner mints a code on the host. */
export const mint = async (req: Request, res: Response) =>
  successResponse(res, await service.mintCode(currentUser(req).organization_id, currentUser(req).id));

/**
 * The machine that is joining. Public by nature: it has no session yet - the code is what says which clinic it is joining - so this route is
 * mounted with a rate limit and nothing else, like the sign-in itself.
 */
export const join = async (req: Request, res: Response) =>
  successResponse(res, await service.join(matchedData(req, { locations: ['body'] }) as { code: string; name: string }));

export const list = async (req: Request, res: Response) => successResponse(res, await service.devices(currentUser(req).organization_id));

export const revoke = async (req: Request, res: Response) =>
  successResponse(res, await service.revoke(req.params.id as string, currentUser(req).organization_id));
