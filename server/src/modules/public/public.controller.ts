import type { Request, Response } from 'express';
import { successResponse } from '../../utils/response';
import * as service from './public.service';

export const specialties = async (_req: Request, res: Response) => successResponse(res, await service.specialties());

export const plans = async (_req: Request, res: Response) => successResponse(res, await service.plans());

export const specialtyRequest = async (req: Request, res: Response) => successResponse(res, await service.specialtyRequest(req.body));

export const demoRequest = async (req: Request, res: Response) => successResponse(res, await service.demoRequest(req.body));

export const unsubscribeStatus = async (req: Request, res: Response) => successResponse(res, { status: await service.unsubscribeStatus(req.query.token) });

export const unsubscribe = async (req: Request, res: Response) => successResponse(res, await service.unsubscribe(req.body.token));
