import crypto from 'crypto';
import { conflict, notFound } from '../../shared/errors';
import { appUrlFor } from '../../shared/app-url';
import { runAsOrganization } from '../../shared/request-context';
import * as auditService from '../audit/audit.service';
import * as repo from './waiting-display.repository';
import { DISPLAY_ENTITY_TYPE, MAX_LIVE_DISPLAYS, SEEN_EVERY_MS } from './waiting-display.constants';

/**
 * 044 (MVP v1.42 §8 rule 26; audit 2026-10-25 TEN-01): waiting-hall screen links. The hall TV used to run an ordinary staff
 * session with Appointments Read — anyone at a public screen could open every patient's file. A link's key
 * `<organization_id>.<display_id>.<secret>` is shown once, stored as the secret's sha-256, opens only the branch's calls
 * feed (`waiting-display.auth.ts`) and never refreshes. The organisation id in the key lets the look-up run under that
 * organisation's row-level security — no bypass client.
 */
export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string | null;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

/** The screen a valid key belongs to. */
export interface DisplayIdentity {
  id: string;
  organization_id: string;
  branch_id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET = /^[A-Za-z0-9_-]{40,64}$/;
const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

const branchOrThrow = async (branch_id: string, actor: Actor) => {
  const branch = await repo.findBranch(branch_id, actor.organization_id);
  if (!branch) throw notFound('errors.branch_not_found');
  return branch;
};

const audit = (actor: Actor, meta: RequestMeta, action: 'create' | 'delete', id: string, branch_id: string, changes: Record<string, { before: unknown; after: unknown }>) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id,
    user_id: actor.id,
    action,
    entity_type: DISPLAY_ENTITY_TYPE,
    entity_id: id,
    description: auditService.describe(action, DISPLAY_ENTITY_TYPE, id),
    changes,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

/** `GET /branches/:branchId/displays` — the branch's screens, newest first, without their keys. */
export const list = async (branch_id: string, actor: Actor) => {
  await branchOrThrow(branch_id, actor);
  return repo.listByBranch(branch_id, actor.organization_id);
};

/** `POST /branches/:branchId/displays` — a new screen; its key and link are in this answer only. */
export const create = async (branch_id: string, name: string, actor: Actor, meta: RequestMeta) => {
  await branchOrThrow(branch_id, actor);
  if ((await repo.countLive(branch_id, actor.organization_id)) >= MAX_LIVE_DISPLAYS) throw conflict('errors.display_limit');
  const id = crypto.randomUUID();
  const secret = crypto.randomBytes(32).toString('base64url');
  const key = `${actor.organization_id}.${id}.${secret}`;
  const row = await repo.create({ id, organization_id: actor.organization_id, branch_id, name, key_hash: sha256(secret), created_by: actor.id });
  await audit(actor, meta, 'create', id, branch_id, { name: { before: null, after: name }, branch_id: { before: null, after: branch_id } });
  const url = `${await appUrlFor(actor.organization_id)}/waiting-display#key=${encodeURIComponent(key)}`;
  return { ...row, key, url };
};

/** `DELETE /branches/:branchId/displays/:displayId` — the screen stops at its next poll. */
export const revoke = async (branch_id: string, display_id: string, actor: Actor, meta: RequestMeta, now: Date = new Date()) => {
  await branchOrThrow(branch_id, actor);
  const { count } = await repo.revoke(display_id, branch_id, actor.organization_id, actor.id, now);
  if (count === 0) throw notFound('errors.display_not_found');
  await audit(actor, meta, 'delete', display_id, branch_id, { revoked_at: { before: null, after: now.toISOString() } });
  return { id: display_id, revoked_at: now };
};

/**
 * The screen a key opens, or null — a malformed key, an unknown or removed screen, a wrong secret (compared in constant
 * time) or a branch that is not active.
 */
export const identify = async (key: string, now: Date = new Date()): Promise<DisplayIdentity | null> => {
  const [organization_id, id, secret, ...rest] = key.split('.');
  if (rest.length > 0 || !UUID.test(organization_id ?? '') || !UUID.test(id ?? '') || !SECRET.test(secret ?? '')) return null;
  return runAsOrganization(organization_id, async () => {
    const row = await repo.findForKey(id, organization_id);
    if (!row || row.revoked_at || row.branch.status !== 'active') return null;
    const stored = Buffer.from(row.key_hash, 'hex');
    const given = Buffer.from(sha256(secret), 'hex');
    if (stored.length !== given.length || !crypto.timingSafeEqual(stored, given)) return null;
    await repo.touchSeen(row.id, organization_id, now, new Date(now.getTime() - SEEN_EVERY_MS));
    return { id: row.id, organization_id: row.organization_id, branch_id: row.branch_id };
  });
};
