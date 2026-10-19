import type { Request, Response } from 'express';
import { successResponse } from '../../utils/response';
import * as service from './public.service';

export const specialties = async (_req: Request, res: Response) => successResponse(res, await service.specialties());

export const plans = async (_req: Request, res: Response) => successResponse(res, await service.plans());
