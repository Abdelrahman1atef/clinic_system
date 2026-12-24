import { body, header, query, matchedData } from 'express-validator';
import type { Request } from 'express';

/** The four effective-access states (spec §3). */
export const ACCESS_STATES = ['00', '01', '10', '11'] as const;

export const validateTransitionPreview = [query('to').isIn(ACCESS_STATES), query('approvedBy').optional().isUUID()];

export const previewQuery = (req: Request) => matchedData<{ to: string; approvedBy?: string }>(req, { locations: ['query'] });

export const validateApplyTransition = [
  body('to').isIn(ACCESS_STATES),
  body('expectedRevision').isInt({ min: 0 }).toInt(),
  body('approvedBy').optional().isUUID(),
  body('reason').optional().isString().bail().trim().isLength({ max: 500 }),
  header('Idempotency-Key').isString().bail().trim().isLength({ min: 8, max: 120 }),
];

export const applyTransitionBody = (req: Request) =>
  matchedData<{ to: '00' | '01' | '10' | '11'; expectedRevision: number; approvedBy?: string; reason?: string }>(req, { locations: ['body'] });
