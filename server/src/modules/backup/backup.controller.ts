import type { Request, Response } from 'express';
import * as service from './backup.service';
import { successResponse } from '../../utils/response';

/** `GET /backups/status` (clinic owner and admin): the last success, its age, and the last failure's reason. */
export const status = async (_req: Request, res: Response) => successResponse(res, await service.status());
