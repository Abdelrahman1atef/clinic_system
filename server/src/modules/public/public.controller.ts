import type { Request, Response } from 'express';
import { publicCachedResponse, successResponse } from '../../utils/response';
import * as service from './public.service';

/** 033 (G27): a minute fresh, five minutes stale while revalidating — the server cache itself clears on every registry write. */
const MAX_AGE = 60;
const STALE = 300;

export const specialties = async (_req: Request, res: Response) => publicCachedResponse(res, await service.specialties(), MAX_AGE, STALE);

export const plans = async (_req: Request, res: Response) => publicCachedResponse(res, await service.plans(), MAX_AGE, STALE);

export const specialtyRequest = async (req: Request, res: Response) => successResponse(res, await service.specialtyRequest(req.body));

export const demoRequest = async (req: Request, res: Response) => successResponse(res, await service.demoRequest(req.body));

export const unsubscribeStatus = async (req: Request, res: Response) => successResponse(res, { status: await service.unsubscribeStatus(req.query.token) });

export const unsubscribe = async (req: Request, res: Response) => successResponse(res, await service.unsubscribe(req.body.token));
