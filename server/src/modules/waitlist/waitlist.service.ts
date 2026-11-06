import type { Prisma } from '@prisma/client';
import { AppError, notFound, validationError } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { nowInZone, parseDate } from '../../shared/time';
import * as waitlistRepository from './waitlist.repository';
import { assertBranchField, branchInScope, worksIn } from '../branch/branch.service';
import { WAITLIST_CREATE_FIELDS, WAITLIST_TRANSITIONS, WAITLIST_UPDATE_FIELDS, type WaitlistStatus } from './waitlist.constants';

interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export const addToWaitlist = async (body: Record<string, unknown>, actor: Actor) => {
  const data = pick(body, WAITLIST_CREATE_FIELDS) as Record<string, unknown>;
  const patient = await waitlistRepository.findPatient(data.patient_id as string, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  // Tenant isolation: an entry is never filed under another organisation's branch.
  await assertBranchField(data.branch_id, actor.organization_id);
  // 047 (MVP v1.45 §6 rule 35): filed in a branch the member works in — the patient's when it is one of theirs, else the active one.
  if (typeof data.branch_id === 'string' && !worksIn(data.branch_id)) throw validationError([{ field: 'branch_id', key: 'errors.branch_not_found' }]);
  const branch_id = (data.branch_id as string | undefined) ?? (worksIn(patient.branch_id) ? patient.branch_id : actor.branch_id);
  return waitlistRepository.create({
    ...(data as Prisma.WaitlistEntryUncheckedCreateInput),
    branch_id,
    preferred_date: data.preferred_date ? parseDate(data.preferred_date as string) : null,
  });
};

export const listWaitlist = async (actor: Actor, branch_id?: string, status?: WaitlistStatus) => {
  // Tenant isolation before the expiry write: another organisation's branch is a 404.
  const branch = await branchInScope(branch_id, actor);
  // Audit G12: an entry expires when its preferred date is before the CLINIC's today (a clinic east of UTC lost the morning's entries a day early).
  const timezone = (await waitlistRepository.findOrganizationTimezone(actor.organization_id))?.timezone ?? 'UTC';
  await waitlistRepository.expirePast(branch, parseDate(nowInZone(timezone).date));
  return waitlistRepository.findMany(branch, actor.organization_id, status);
};

export const updateWaitlist = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const existing = await waitlistRepository.findById(id, actor.organization_id);
  // 047: another branch's entry is not one of the member's.
  if (!existing || !worksIn(existing.branch_id)) throw notFound('errors.waitlist_not_found');
  const data = pick(body, WAITLIST_UPDATE_FIELDS) as Record<string, unknown>;
  const next = data.status as WaitlistStatus | undefined;
  if (next && next !== existing.status && !WAITLIST_TRANSITIONS[existing.status].includes(next)) {
    throw new AppError(409, 'errors.invalid_transition', undefined, { from: existing.status, to: next });
  }
  return waitlistRepository.update(id, {
    ...(data as Prisma.WaitlistEntryUncheckedUpdateInput),
    ...(data.preferred_date !== undefined ? { preferred_date: data.preferred_date ? parseDate(data.preferred_date as string) : null } : {}),
  });
};

export const removeFromWaitlist = async (id: string, actor: Actor) => {
  const existing = await waitlistRepository.findById(id, actor.organization_id);
  if (!existing || !worksIn(existing.branch_id)) throw notFound('errors.waitlist_not_found');
  return waitlistRepository.remove(id);
};
