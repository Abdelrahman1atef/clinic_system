import type { NextFunction, Request, Response } from 'express';
import { notFound } from '../../shared/errors';
import { TEST_CARDS } from '../../shared/payments/sandbox';

/**
 * 032 (contracts/gateway.md): what reaches the handlers. A callback's provider is a short lowercase name (anything else
 * looks like an unknown route); its body must be the raw bytes (the signature is checked over them). The sandbox page
 * takes a session id of the sandbox's own shape and, on a choice, one of the test cards or `cancel`.
 */
const PROVIDER = /^[a-z][a-z0-9_-]{1,29}$/;
const SESSION = /^cs_sbx_[0-9a-f]{24}$/;
const CHOICES = new Set([...TEST_CARDS.map((card) => card.id), 'cancel']);

export const validateCallback = (req: Request, _res: Response, next: NextFunction) => {
  if (!PROVIDER.test(String(req.params.provider ?? ''))) return next(notFound('errors.route_not_found'));
  if (!Buffer.isBuffer(req.body)) req.body = Buffer.alloc(0);
  return next();
};

export const validateSandboxSession = (req: Request, _res: Response, next: NextFunction) => {
  if (!SESSION.test(String(req.params.session ?? ''))) return next(notFound('errors.route_not_found'));
  return next();
};

export const validateSandboxChoice = (req: Request, _res: Response, next: NextFunction) => {
  const card = (req.body as Record<string, unknown> | undefined)?.card;
  req.body = { card: typeof card === 'string' && CHOICES.has(card) ? card : 'cancel' };
  return next();
};
