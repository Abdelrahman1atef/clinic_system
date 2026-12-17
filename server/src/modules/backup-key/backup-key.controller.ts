import type { Request, Response } from 'express';
import * as service from './backup-key.service';
import { successResponse } from '../../utils/response';

/** `GET /backup-key/custody` (clinic owner): what this installation can prove about the backup key, and what the clinic attests. */
export const custody = async (_req: Request, res: Response) => successResponse(res, await service.custody());
