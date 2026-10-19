import type { NextFunction, Request, Response } from 'express';
import { clientIp, userAgent } from '../../shared/request-meta';
import { sendSignInResult } from '../../shared/session-response';
import { errorResponse, successResponse } from '../../utils/response';
import * as service from './signup.service';

/** 031 (MVP v1.26 §26 G26): sign-up switched off answers 404 on every sign-up route. */
export const requireSignupEnabled = (_req: Request, res: Response, next: NextFunction) =>
  service.signupEnabled() ? next() : errorResponse(res, 404, 'errors.signup_disabled');

export const options = (_req: Request, res: Response) => successResponse(res, service.options());

export const signup = async (req: Request, res: Response) => successResponse(res, await service.signup(req.body));

export const resend = async (req: Request, res: Response) => successResponse(res, await service.resend(String(req.body.email)));

export const verify = async (req: Request, res: Response) => {
  const meta = { ip_address: clientIp(req), user_agent: userAgent(req) };
  const result = await service.verify(String(req.body.token), { user_agent: userAgent(req), ip_address: clientIp(req) }, meta);
  return sendSignInResult(res, result);
};
