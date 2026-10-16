import type { Request, Response } from 'express';
import * as mfaService from './mfa.service';
import * as authService from '../auth/auth.service';
import { successResponse, noContentResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { AppError } from '../../shared/errors';
import { clientIp, userAgent } from '../../shared/request-meta';
import { setSessionCookie } from '../../shared/cookies';

const meta = (req: Request) => ({ ip_address: clientIp(req), user_agent: userAgent(req) });

/** `POST /auth/factor/setup`: with a challenge token (sign-in asked for set-up) or signed in (turning it on). */
export const setup = async (req: Request, res: Response) => {
  const token = req.body.challenge_token as string | undefined;
  const result = token ? await authService.startFactorSetup(token) : await mfaService.beginEnrolment(currentUser(req).id);
  return successResponse(res, result, 'messages.factor_setup_started');
};

/** `POST /auth/factor/confirm`: the first code. From a challenge it also opens the session. */
export const confirm = async (req: Request, res: Response) => {
  const { challenge_token, code } = req.body as { challenge_token?: string; code: string };
  if (!challenge_token) return successResponse(res, await mfaService.confirmEnrolment(currentUser(req).id, code, meta(req)), 'messages.factor_confirmed');

  const { session, recovery_codes } = await authService.confirmFactorSetup(challenge_token, code, { user_agent: userAgent(req), ip_address: clientIp(req) }, meta(req));
  setSessionCookie(res, session.refreshToken);
  const { refreshToken: _omitted, ...body } = session;
  return successResponse(res, { recovery_codes, ...body }, 'messages.factor_confirmed');
};

export const myFactor = async (req: Request, res: Response) => successResponse(res, await mfaService.statusOf(currentUser(req).id));

export const regenerate = async (req: Request, res: Response) =>
  successResponse(res, await mfaService.regenerate(currentUser(req).id, req.body.code as string, meta(req)), 'messages.factor_regenerated');

export const disable = async (req: Request, res: Response) => {
  await mfaService.disable(currentUser(req).id, req.body.code as string, meta(req));
  return noContentResponse(res);
};

/** `POST /users/:id/factor/reset` — an administrator (Users Write) clears another member's factor. */
export const reset = async (req: Request, res: Response) => {
  const actor = currentUser(req);
  const userId = req.params.id as string;
  if (userId === actor.id) throw new AppError(403, 'errors.cannot_reset_own_factor');
  await mfaService.reset(userId, actor.organization_id, { id: actor.id }, meta(req));
  return noContentResponse(res);
};
