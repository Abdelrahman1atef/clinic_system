import type { SupportAccess } from '@prisma/client';
import { notFound } from '../../shared/errors';
import * as auditService from '../audit/audit.service';
import * as platformAuditService from '../platform-audit/platform-audit.service';
import * as supportSessionService from '../support-session/support-session.service';
import * as repo from './support-access.repository';

/**
 * 028 US8 (MVP v1.23 section 25 P46, P51): the Owner's *Support access* page - the clinic's setting, and the support sessions of
 * its people (pending, active, past) with approve, decline and end. A setting of *off* ends every active session at once.
 */
export interface Meta {
  ip_address: string | null;
  user_agent: string | null;
}

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export const get = async (organizationId: string) => {
  const organization = await repo.findSetting(organizationId);
  if (!organization) throw notFound('errors.not_found');
  return { setting: organization.support_access, sessions: await supportSessionService.listForOrganization(organizationId) };
};

/** `PUT /support-access`: recorded in both logs; *off* ends the active sessions (`setting_off`). */
export const setSetting = async (actor: Actor, setting: SupportAccess, meta: Meta) => {
  const before = await repo.findSetting(actor.organization_id);
  if (!before) throw notFound('errors.not_found');
  if (before.support_access !== setting) {
    await repo.updateSetting(actor.organization_id, setting);
    void auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'support_access',
      entity_id: actor.organization_id,
      description: 'support_access.setting',
      changes: { support_access: { before: before.support_access, after: setting } },
      ip_address: meta.ip_address,
      user_agent: meta.user_agent,
    });
    platformAuditService.recordQuietly({
      action: 'support_session.setting',
      target_type: 'organization',
      target_id: actor.organization_id,
      organization_id: actor.organization_id,
      outcome: 'success',
      changes: { support_access: { before: before.support_access, after: setting }, by_user_id: actor.id },
      ip_address: meta.ip_address,
      user_agent: meta.user_agent,
    });
  }
  if (setting === 'off') await supportSessionService.endAllFor({ organization_id: actor.organization_id }, 'setting_off', meta);
  return { setting };
};

export const approve = (actor: Actor, id: string, meta: Meta) => supportSessionService.decide(actor.organization_id, id, 'approve', actor, meta);
export const decline = (actor: Actor, id: string, meta: Meta) => supportSessionService.decide(actor.organization_id, id, 'decline', actor, meta);
export const end = (actor: Actor, id: string, meta: Meta) => supportSessionService.end(id, { kind: 'owner', user_id: actor.id, organization_id: actor.organization_id }, meta);
