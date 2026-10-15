import { Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { AuthRequest } from './auth.middleware';
import { resolveRoute } from '../modules/audit/audit.constants';
import * as auditService from '../modules/audit/audit.service';
import { clientIp, userAgent } from '../shared/request-meta';
import { runAsOrganization } from '../shared/request-context';
import { env } from '../config/env';

type Envelope = { status?: string; data?: unknown };

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** The organisation a bearer token claims — only used to scope the audit snapshot; `authenticate` still decides access. */
const organizationOfToken = (header: string | undefined): string | undefined => {
  if (!header?.startsWith('Bearer ')) return undefined;
  try {
    const claims = jwt.verify(header.slice('Bearer '.length).trim(), env.JWT_SECRET, { algorithms: ['HS256'] }) as { organization_id?: unknown };
    return typeof claims.organization_id === 'string' ? claims.organization_id : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Spec §17 audit middleware. Runs before routing:
 *  1. decides from method + path whether the request is auditable (registry),
 *  2. snapshots the record before an update (research R3),
 *  3. captures the response envelope by wrapping res.json (R4),
 *  4. after the response finished with 2xx, builds the entry (diff for updates) and hands it to the
 *     queue without awaiting (R5) — the client never waits for the audit write.
 */
export const auditLog = (req: AuthRequest, res: Response, next: NextFunction) => {
  const plan = resolveRoute(req.method, req.originalUrl);
  if (!plan) return next();

  // 028: this runs before `authenticate`, so the request has no organisation yet — the snapshot reads as the token's own.
  const snapshotOrganization = plan.needsBefore ? organizationOfToken(req.headers.authorization) : undefined;
  const before =
    plan.needsBefore && plan.resource && plan.id && snapshotOrganization
      ? runAsOrganization(snapshotOrganization, () => auditService.snapshot(plan.resource!, plan.id!)).catch(() => null)
      : Promise.resolve(null);

  let envelope: Envelope | undefined;
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    envelope = body as Envelope;
    return originalJson(body);
  }) as Response['json'];

  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    void before.then((snapshot) => {
      const data = asRecord(envelope?.data);
      const actor = req.user ?? (plan.action === 'login' ? (asRecord(data?.user) as { id: string; organization_id: string; branch_id?: string } | null) : null);
      if (!actor) return;

      const entityId =
        plan.action === 'login' || plan.action === 'logout'
          ? actor.id
          : plan.id ?? (typeof data?.id === 'string' ? data.id : actor.id);
      // 022: a hard delete keeps the removed record (every field before -> null); otherwise the fields the request changed.
      const changes = !plan.needsBefore
        ? null
        : plan.action === 'delete' && plan.resource?.hardDelete
          ? auditService.removal(auditService.sanitize(snapshot))
          : auditService.diff(auditService.sanitize(snapshot), auditService.sanitize(data));

      void auditService.record({
        organization_id: actor.organization_id,
        branch_id: actor.branch_id ?? null,
        user_id: actor.id,
        action: plan.action,
        entity_type: plan.entityType,
        entity_id: entityId,
        description: plan.id || data?.id || plan.action === 'login' || plan.action === 'logout'
          ? auditService.describe(plan.action, plan.entityType, entityId)
          : `${plan.action} ${plan.entityType} via ${req.method} ${req.originalUrl.split('?')[0]}`,
        changes,
        ip_address: clientIp(req),
        user_agent: userAgent(req),
      });
    });
  });

  return next();
};
