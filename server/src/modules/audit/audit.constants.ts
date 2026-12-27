import { $Enums } from '@prisma/client';
import { findResource, type AuditedResource } from './audit.registry';

export const AUDIT_ACTIONS = Object.values($Enums.AuditAction) as readonly $Enums.AuditAction[];
export type AuditAction = $Enums.AuditAction;

/** Spec §17 rule 5 — never in `changes`; `updated_at` is noise. */
export const EXCLUDED_FIELDS = new Set(['password', 'password_hash', 'updated_at', 'search_text', 'totp_secret', 'totp_last_step', 'recovery_codes']);

export const DEFAULT_PAGE_SIZE = 20;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const RESOURCE_PATH = new RegExp(`^/api/v1/([a-z-]+)(?:/(${UUID}))?(?:/([a-z-]+))?/?$`, 'i');
const CARE_EPISODE_SELF_AUDITED = new RegExp(
  `^/api/v1/care-episodes/(?:encounters|appointments)/${UUID}/(?:takeover-context|takeover|provider-transfers|desk-handovers|resolve-assignment)$|^/api/v1/care-episodes/transfers/${UUID}/(?:accept|reject|withdraw)$`,
  'i',
);

export type PlannedAction = 'create' | 'update' | 'delete' | 'login' | 'logout' | 'read';

export interface AuditPlan {
  action: PlannedAction;
  resource?: AuditedResource;
  /** Entity type for auth events (user). */
  entityType: string;
  /** Id parsed from the URL (update/delete/read). */
  id?: string;
  /** Whether a before-snapshot is needed (update only). */
  needsBefore: boolean;
}

/**
 * Decides whether a request is auditable and how, from method + path alone (the middleware runs
 * before routing, so no params exist yet). Returns null for everything that is never recorded.
 */
export const resolveRoute = (method: string, path: string): AuditPlan | null => {
  const clean = path.split('?')[0];
  // These routes resolve/audit the actual CareEpisode from an appointment/encounter/offer ID in their service transaction;
  // the generic one-resource/one-id route parser cannot safely derive that parent from their nested paths.
  if (CARE_EPISODE_SELF_AUDITED.test(clean) && (method === 'GET' || method === 'POST')) return null;
  if (clean === '/api/v1/auth/login' && method === 'POST') return { action: 'login', entityType: 'user', needsBefore: false };
  // 079 WP-04 T132-01: the machine that joins has no session, so there is no actor to attribute a `create` to - the pairing code is what says
  // which clinic it is joining, and the mint that produced it is recorded against the Owner who minted it. Listed in unresolved-routes.json.
  if (clean === '/api/v1/devices/join' && method === 'POST') return null;
  // 079 WP-04 T132-01: minting is recorded by `mintCode` inside the transaction that writes the code, against the code's own id - the walker
  // would record the route as the resource its first segment names, which is not the row that was written.
  if (clean === '/api/v1/pairing-codes' && method === 'POST') return null;
  // 026 (R2): logout no longer carries a JWT, so the generic middleware has no actor to attribute it to — the
  // controller records its own `logout` entry from the cookie's session (self-audited, like change-password).

  const match = RESOURCE_PATH.exec(clean);
  if (!match) return null;
  const [, route, id, sub] = match;
  const resource = findResource(route);
  if (!resource) return null;
  // 013 K1: `POST /patients/search` and the like read a list; the generic rule would call them a create.
  if (sub && !id && resource.unaudited?.includes(sub)) return null;
  // 020 research R6: a write on a self-audited sub-path (e.g. `PUT /appointments/:id/intake`) is recorded by its
  // service; reads still follow `readSubs` below.
  if (sub && id && method !== 'GET' && resource.selfAudited?.includes(sub)) return null;

  // Nested collections (e.g. POST /branches/:id/rooms) create the sub-resource, not update the parent.
  // 011 research R11: a parent-scoped `nested` map is consulted first, so e.g.
  // `POST /treatment-phases/:id/procedures` records a `planned_procedure`, not the global `procedures` entry.
  const nestedRoute = sub ? resource.nested?.[sub] : undefined;
  const nested = nestedRoute ? findResource(nestedRoute) : sub ? findResource(sub) : undefined;
  if (nested && id && method === 'POST') {
    return { action: 'create', resource: nested, entityType: nested.entityType, needsBefore: false };
  }

  switch (method) {
    case 'POST':
      // POST on a sub-resource of an existing record counts as an update of that record.
      return id ? { action: 'update', resource, entityType: resource.entityType, id, needsBefore: true } : { action: 'create', resource, entityType: resource.entityType, needsBefore: false };
    case 'PUT':
    case 'PATCH':
      return id ? { action: 'update', resource, entityType: resource.entityType, id, needsBefore: true } : null;
    case 'DELETE':
      return id
        ? { action: 'delete', resource, entityType: resource.entityType, id, needsBefore: !!resource.softDelete || !!resource.hardDelete }
        : null;
    case 'GET':
      if (id && !sub && resource.sensitiveRead) {
        return { action: 'read', resource, entityType: resource.entityType, id, needsBefore: false };
      }
      if (id && sub && resource.readSubs?.includes(sub)) {
        return { action: 'read', resource, entityType: resource.entityType, id, needsBefore: false };
      }
      return null;
    default:
      return null;
  }
};
