import { Request, Response } from 'express';
import * as clinicalExchangeService from './clinical-exchange.service';
import { currentUser } from '../../middleware/auth.middleware';
import { noContentResponse } from '../../utils/response';

export const createReportEvent = async (req: Request, res: Response) => {
  await clinicalExchangeService.recordReportEvent(currentUser(req), req.body);
  return noContentResponse(res);
};
