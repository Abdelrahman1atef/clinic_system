import { Request, Response, NextFunction } from 'express';
import { newReference, runWithContext } from '../shared/request-context';

/**
 * 026 (R13, FR-018): the very first middleware. Opens a request context carrying a fresh reference, sets it on
 * the response as `X-Request-Id` immediately (so it is present even if a later middleware throws before routing),
 * and runs the rest of the chain inside it so `errorResponse` and the logger can read it back.
 */
export const requestContext = (req: Request, res: Response, next: NextFunction) => {
  const requestId = newReference();
  res.setHeader('X-Request-Id', requestId);
  runWithContext({ requestId }, next);
};
