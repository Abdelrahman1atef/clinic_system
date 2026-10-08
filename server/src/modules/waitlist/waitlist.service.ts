import type { Prisma } from '@prisma/client';
import { AppError, notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { nowInZone, parseDate } from '../../shared/time';
import * as waitlistRepository from './waitlist.repository';
import { assertBranchField, branchInScope } from '../branch/branch.service';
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
  return waitlistRepository.create({
    ...(data as Prisma.WaitlistEntryUncheckedCreateInput),
    branch_id: (data.branch_id as string | undefined) ?? patient.branch_id,
    preferred_date: data.preferred_date ? parseDate(data.preferred_date as string) : null,
  });
};

export const listWaitlist = async (actor: Actor, branch_id?: string, status?: WaitlistStatus) => {
  // Tenant isolation before the expiry write: another organisation's branch is a 404.
  const branch = await branchInScope(branch_id, actor);
  await waitlistRepository.expirePast(branch, parseDate(nowInZone('UTC').date));
  return waitlistRepository.findMany(branch, actor.organization_id, status);
};

export const updateWaitlist = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const existing = await waitlistRepository.findById(id, actor.organization_id);
  if (!existing) throw notFound('errors.waitlist_not_found');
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
  if (!existing) throw notFound('errors.waitlist_not_found');
  return waitlistRepository.remove(id);
};
