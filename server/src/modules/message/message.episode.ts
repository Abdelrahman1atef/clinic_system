import type { Prisma } from '@prisma/client';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { conflict, forbidden, notFound } from '../../shared/errors';
import { isoDate, zonedDateTime } from '../../shared/time';
import * as permissionService from '../permission/permission.service';
import * as messageRepository from './message.repository';
import type { Actor, RelatedRef } from './message.service';
import { worksIn } from '../branch/branch.service';
import * as entitlementService from '../entitlement/entitlement.service';
import { lockActiveEpisodeMember, lockCareEpisode, lockUserPermissionRoles } from '../care-episode/care-episode.lock';
import { memberWorksInBranch } from '../care-episode/care-episode.repository';

export const prepareMessageGuard = async (related: RelatedRef | null | undefined, patientId: string, actor: Actor) => {
  if (!related || CARE_EPISODE_POLICY_MODE !== 'strict') return;
  const rx = related.type === 'prescription';
  if (rx && actor.sid) throw forbidden('errors.support_session_read_only');
  const snapshot = await messageRepository.messageEpisode(related, actor.organization_id, patientId);
  if (!snapshot || !worksIn(snapshot.branch_id)) throw notFound('message.related_not_found');
  const entitlements = await entitlementService.resolve(actor.organization_id);
  return async (tx: Prisma.TransactionClient, branchId: string, timeZone: string) => {
    if (!snapshot.standalone && !(await lockCareEpisode(tx, snapshot.id))) throw conflict('errors.stale_update');
    const current = await messageRepository.messageEpisode(related, actor.organization_id, patientId, tx);
    if (!current || current.branch_id !== branchId || current.branch_id !== snapshot.branch_id ||
        current.standalone !== snapshot.standalone) throw conflict('errors.stale_update');
    if (!(await lockActiveEpisodeMember(tx, actor.organization_id, actor.id))) throw forbidden('errors.account_inactive');
    await lockUserPermissionRoles(tx, actor.organization_id, actor.id);
    const grants = await permissionService.effectivePermissionsInTransaction(tx, actor.id, entitlements);
    const has = (resource: string, action: string) => grants.some((g) => g.resource === resource && g.action === action);
    if (!has('messages', 'send') || (!has('branches', 'access_all') &&
        !(await memberWorksInBranch(tx, actor.id, actor.organization_id, branchId)))) throw forbidden();
    if (current.standalone) return;
    if (snapshot.standalone || current.id !== snapshot.id || current.revision !== snapshot.revision) throw conflict('errors.stale_update');
    if (current.status === 'closed') throw conflict('errors.care_episode_closed');
    const clinical = rx || related.type === 'encounter';
    if (current.responsible_provider_id !== actor.id && (clinical || current.responsible_receptionist_id !== actor.id)) {
      throw forbidden('errors.care_episode_not_responsible');
    }
    if (rx && (!has('prescriptions', 'print') || (!has('prescriptions', 'read') &&
        (!current.encounter || isoDate(current.encounter.encounter_date) !== zonedDateTime(new Date(), timeZone).date)))) throw forbidden();
  };
};
