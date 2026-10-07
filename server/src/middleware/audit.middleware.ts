import { Request, Response, NextFunction } from 'express';
import { AuthRequest } from './auth.middleware';
import { resolveRoute } from '../modules/audit/audit.constants';
import * as auditService from '../modules/audit/audit.service';

type Envelope = { status?: string; data?: unknown };

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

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

  const before = plan.needsBefore && plan.resource && plan.id ? auditService.snapshot(plan.resource, plan.id).catch(() => null) : Promise.resolve(null);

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
        user_agent: req.get('user-agent') ?? null,
      });
    });
  });

  return next();
};

const clientIp = (req: Request) => {
  const forwarded = req.get('x-forwarded-for');
  return (forwarded ? forwarded.split(',')[0].trim() : req.ip) ?? null;
};
