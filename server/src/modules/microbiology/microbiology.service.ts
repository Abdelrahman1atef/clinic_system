import type { Prisma } from '@prisma/client';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { badRequest, conflict, notFound } from '../../shared/errors';
import { isoDate, nowInZone, parseDate } from '../../shared/time';
import { assertEncounterProviderResponsible } from '../care-episode/care-episode.policy';
import * as repo from './microbiology.repository';
import { SAMPLE_FIELDS, isValidCounts } from './microbiology.constants';

/**
 * MVP §10 rule P23 (v1.16, 021 research R25, FR-096) — periodontal microbiology samples per patient: date,
 * sites sampled, laboratory, a panel of 12 species with semi-quantitative counts. Soft-deleted, never purged.
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

const nameOf = (u: { id: string; first_name: string; last_name: string }) => ({ id: u.id, name: `${u.first_name} ${u.last_name}` });

export const toSample = (row: repo.SampleRow) => ({
  id: row.id,
  patient_id: row.patient_id,
  branch_id: row.branch_id,
  encounter_id: row.encounter_id,
  sample_date: isoDate(row.sample_date),
  sites: row.sites,
  laboratory: row.laboratory,
  counts: row.counts,
  notes: row.notes,
  recorded_by: nameOf(row.recorder),
  created_at: row.created_at,
  updated_at: row.updated_at,
});

export type Sample = ReturnType<typeof toSample>;

const assertPatient = async (patientId: string, actor: Actor) => {
  const patient = await repo.findPatient(patientId, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  return patient;
};

const assertSample = async (id: string, actor: Actor) => {
  const sample = await repo.findById(id, actor.organization_id);
  if (!sample) throw notFound('errors.microbiology_sample_not_found');
  return sample;
};

const encounterForWrite = async (encounterId: unknown, patientId: string, branchId: string, actor: Actor) => {
  if (typeof encounterId !== 'string' || encounterId.length === 0) {
    if (CARE_EPISODE_POLICY_MODE === 'strict') throw conflict('errors.care_episode_assignment_required');
    return null;
  }
  const encounter = await repo.findEncounter(encounterId, actor.organization_id);
  if (!encounter || encounter.patient_id !== patientId || encounter.branch_id !== branchId) throw notFound('errors.encounter_not_found');
  if (encounter.status !== 'in_progress') throw conflict('errors.care_episode_closed');
  return encounter.id;
};

const authorizeEncounterWrite = (encounterId: string, actor: Actor) => (tx: Prisma.TransactionClient) =>
  assertEncounterProviderResponsible(encounterId, actor, tx);

const dataOf = async (body: Record<string, unknown>, actor: Actor, branch_id: string) => {
  const data: Record<string, unknown> = {};
  for (const field of SAMPLE_FIELDS) if (field in body) data[field] = body[field];

  if (typeof data.sample_date !== 'string') throw badRequest('errors.microbiology_sample_date_required');
  const today = nowInZone(await repo.findBranchTimezone(branch_id)).date;
  if (data.sample_date > today) throw badRequest('errors.microbiology_sample_date_future');

  if (data.counts !== undefined && !isValidCounts(data.counts)) throw badRequest('errors.microbiology_counts_invalid');

  return {
    sample_date: parseDate(data.sample_date as string),
    sites: typeof data.sites === 'string' && data.sites.trim() !== '' ? data.sites.trim() : null,
    laboratory: typeof data.laboratory === 'string' && data.laboratory.trim() !== '' ? data.laboratory.trim() : null,
    counts: (data.counts ?? {}) as Prisma.InputJsonValue,
    notes: typeof data.notes === 'string' && data.notes.trim() !== '' ? data.notes.trim() : null,
  };
};

export const listForPatient = async (patientId: string, actor: Actor): Promise<Sample[]> => {
  await assertPatient(patientId, actor);
  return (await repo.listForPatient(patientId, actor.organization_id)).map(toSample);
};

export const getSample = async (id: string, actor: Actor): Promise<Sample> => toSample(await assertSample(id, actor));

export const createSample = async (patientId: string, body: Record<string, unknown>, actor: Actor): Promise<Sample> => {
  const patient = await assertPatient(patientId, actor);
  const data = await dataOf(body, actor, patient.branch_id);
  const encounterId = await encounterForWrite(body.encounter_id, patientId, patient.branch_id, actor);
  const created = await repo.create({
    ...data, patient_id: patientId, branch_id: patient.branch_id, encounter_id: encounterId, recorded_by: actor.id,
  }, encounterId ? authorizeEncounterWrite(encounterId, actor) : undefined);
  return toSample(created);
};

export const updateSample = async (id: string, body: Record<string, unknown>, actor: Actor): Promise<Sample> => {
  const sample = await assertSample(id, actor);
  if (typeof body.encounter_id === 'string' && body.encounter_id !== sample.encounter_id) throw conflict('errors.care_episode_assignment_required');
  const encounterId = await encounterForWrite(sample.encounter_id, sample.patient_id, sample.branch_id, actor);
  const data = await dataOf(body, actor, sample.branch_id);
  const updated = await repo.update(id, data, encounterId ?? undefined, encounterId ? authorizeEncounterWrite(encounterId, actor) : undefined);
  return toSample(updated);
};

export const deleteSample = async (id: string, actor: Actor): Promise<void> => {
  const sample = await assertSample(id, actor);
  const encounterId = await encounterForWrite(sample.encounter_id, sample.patient_id, sample.branch_id, actor);
  await repo.softDelete(id, encounterId ?? undefined, encounterId ? authorizeEncounterWrite(encounterId, actor) : undefined);
};
