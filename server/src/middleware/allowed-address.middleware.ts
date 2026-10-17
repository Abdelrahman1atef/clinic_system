import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { errorResponse } from '../utils/response';
import { clientIp } from '../shared/request-meta';
import { parseAllowlist } from '../shared/ip-allowlist';

/**
 * 027 (FR-024, MVP v1.22 §25 P6): the platform routes answer only to the allowed addresses (`PLATFORM_ALLOWED_IPS`, the
 * same value Caddy checks). Any other address gets a plain 404 — the console's existence is not revealed — and one log
 * line. The list is read at call time (a test may change it); an empty list allows everyone outside production, where
 * `env.ts` refuses to start without one.
 */
let cache: { raw: string; list: ReturnType<typeof parseAllowlist> } | null = null;

const currentList = () => {
  const raw = env.PLATFORM_ALLOWED_IPS;
  if (!cache || cache.raw !== raw) cache = { raw, list: parseAllowlist(raw) };
  return cache.list;
};

/** True when the request's address may use the platform routes (028: the support-session exchange checks it too). */
export const addressAllowed = (req: Request): boolean => {
  const list = currentList();
  return list.empty || list.isAllowed(clientIp(req));
};

export const requireAllowedAddress = (req: Request, res: Response, next: NextFunction) => {
  const list = currentList();
  if (list.empty) return next();
  const ip = clientIp(req);
  if (list.isAllowed(ip)) return next();
  logger.warn('Platform request from an address that is not allowed', { ip, method: req.method, path: req.path });
  return errorResponse(res, 404, 'errors.route_not_found');
};
