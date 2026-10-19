import type { NextFunction, Request, Response } from 'express';
import type { PlatformRequest } from './platform-auth.middleware';
import { clientIp, userAgent } from '../shared/request-meta';
import { matchRule } from '../modules/platform-audit/platform-audit.registry';
import { auditContextOf, recordQuietly, type PlatformAuditEntry } from '../modules/platform-audit/platform-audit.service';
import { logEvent } from '../shared/log/events';
import { logger } from '../config/logger';

const PLATFORM_MOUNT = '/api/v1/platform';

const outcomeOf = (status: number): PlatformAuditEntry['outcome'] => (status >= 500 ? 'failed' : status >= 400 ? 'refused' : 'success');

const pick = (source: unknown, fields: readonly string[]): Record<string, unknown> | null => {
  if (!source || typeof source !== 'object') return null;
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const value = (source as Record<string, unknown>)[field];
    if (value !== undefined) out[field] = value;
  }
  return Object.keys(out).length ? out : null;
};

/** The request path relative to the platform mount, no query (`/admins/<id>`). */
const pathOf = (req: Request): string => {
  const path = req.originalUrl.split('?')[0];
  return path.startsWith(PLATFORM_MOUNT) ? path.slice(PLATFORM_MOUNT.length) || '/' : path;
};

/**
 * 027 (FR-037–FR-039, MVP v1.22 §17 rule 8): records every platform request — success and refusal alike — with the
 * actor, role, action, target, clinic, reason, outcome, address and user agent. It runs when the response has been
 * sent (never delays it, never fails it). What goes into `changes` is an allow-list from the registry; a handler may add
 * what only it knows through `setAuditContext`. Requests refused before routing (an address that is not allowed)
 * are not recorded here — they are logged, since an unauthenticated flood must not become a database write.
 */
export const platformAudit = (req: PlatformRequest, res: Response, next: NextFunction) => {
  res.on('finish', () => {
    // Audit 2026-10-19 (AUD-21): a listener that throws becomes an uncaught exception and stops the process.
    try {
      recordRequest(req, res);
    } catch (err) {
      logger.error('Platform audit could not record a request', { error: (err as Error).message });
    }
  });
  next();
};

const recordRequest = (req: PlatformRequest, res: Response) => {
    const match = matchRule(req.method, pathOf(req));
    if (!match || match.rule.skip) return;
    const { rule, params } = match;
    const context = auditContextOf(res);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : null;
    const kept = rule.fields ? pick(req.body, rule.fields) : null;
    const changes = { ...(kept ?? {}), ...(context.changes ?? {}) };
    // 029 (FR-011): an operational signal for writes only — the platform audit table (above) is the record of truth.
    if (req.method !== 'GET') logEvent('platform.action', { action: context.action ?? rule.action, target_type: context.target_type ?? rule.targetType ?? '' });
    recordQuietly({
      platform_admin_id: context.platform_admin_id ?? req.platformAdmin?.id ?? null,
      role: context.role ?? req.platformAdmin?.role ?? null,
      action: context.action ?? rule.action,
      target_type: context.target_type ?? rule.targetType ?? null,
      target_id: context.target_id ?? (rule.targetParam ? params[rule.targetParam] || null : null),
      organization_id: context.organization_id ?? (rule.organizationParam ? params[rule.organizationParam] || null : null),
      reason: context.reason ?? reason,
      outcome: outcomeOf(res.statusCode),
      changes: Object.keys(changes).length ? (changes as PlatformAuditEntry['changes']) : null,
      ip_address: clientIp(req),
      user_agent: userAgent(req),
    });
};
