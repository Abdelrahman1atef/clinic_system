import type { Request, Response } from 'express';
import { acceptedResponse } from '../../utils/response';
import * as service from './site-event.service';

export const record = async (req: Request, res: Response) => acceptedResponse(res, { status: 'accepted', stored: await service.record(req.body.events) });
