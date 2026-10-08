import { NextFunction, Request, Response } from 'express';
import { successResponse, textResponse } from '../../utils/response';
import * as webhookService from './webhook.service';
import { VERIFY_QUERY } from './webhook.constants';

/** 404 before anything else unless the WhatsApp provider is Meta's (the routes look absent otherwise). */
export const whatsappEnabled = (_req: Request, _res: Response, next: NextFunction) => {
  webhookService.assertEnabled();
  return next();
};

/** Meta's verification handshake: the challenge echoed as plain text (the only non-JSON reply, research R13). */
export const verifyWhatsApp = (req: Request, res: Response) => {
  const query = req.query as Record<string, unknown>;
  const challenge = webhookService.verify({ mode: query[VERIFY_QUERY.mode], token: query[VERIFY_QUERY.token], challenge: query[VERIFY_QUERY.challenge] });
  return textResponse(res, challenge);
};

/** A signed status report (verified and parsed by the validator). */
export const receiveWhatsApp = async (req: Request, res: Response) => successResponse(res, await webhookService.receive(req.body));
