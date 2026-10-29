import { AppError, notFound } from '../../shared/errors';
import { coverageFailures, coverageStatus, normaliseCoverage, type CoverageFailure, type CoverageInput, type NormalisedCoverage } from '../../shared/coverage';
import { personRef } from '../../shared/person';
import { dateInZone, isoDate, parseDate } from '../../shared/time';
import * as auditService from '../audit/audit.service';
import * as insuranceCompanyService from '../insurance-company/insurance-company.service';
import * as patientRepository from './patient.repository';
import * as repo from './patient.coverage.repository';

/**
 * MVP v1.16 §7 rule 13 (021 research R34, FR-118–FR-121): the patient's file type and coverage. A patient has at most
 * one current coverage (none = cash); recording a new one ends the current one (`valid_to` = the organisation's
 * today) in the same transaction, and the replaced ones are kept as history, never deleted. Read with Patients Read,
 * recorded with Patients Update; every save is recorded here (the audit middleware skips the route): a create of the
 * new coverage and an update of the one it replaced.
 */

export const COVERAGE_ENTITY_TYPE = 'patient_coverage';

export interface CoverageActor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

const NO_META: RequestMeta = { ip_address: null, user_agent: null };

// ---- serialization ------------------------------------------------------------------------------------------

const numberOrNull = (value: { toString(): string } | null): number | null => (value === null ? null : Number(value));
const dayOrNull = (value: Date | null): string | null => (value ? isoDate(value) : null);

/** A coverage as the API returns it, with its expiry status on `today` (worked out, never stored). */
export const toCoverage = (row: repo.CoverageRow, today: string) => {
  const cardExpiry = dayOrNull(row.card_expiry);
  return {
    id: row.id,
    patient_id: row.patient_id,
    file_type: row.file_type,
    discount_pct: numberOrNull(row.discount_pct),
    insurance_company: row.insurance_company,
    insurance_class: row.insurance_class,
    policy_number: row.policy_number,
    policy_name: row.policy_name,
    member_number: row.member_number,
    card_expiry: cardExpiry,
    copay_pct: numberOrNull(row.copay_pct),
    medication_copay_pct: numberOrNull(row.medication_copay_pct),
    is_current: row.is_current,
    valid_from: isoDate(row.valid_from),
    valid_to: dayOrNull(row.valid_to),
    recorded_by: personRef(row.recorder),
    status: coverageStatus(cardExpiry, today),
    created_at: row.created_at,
  };
};

export type Coverage = ReturnType<typeof toCoverage>;

// ---- helpers ------------------------------------------------------------------------------------------------

/**
 * The organisation's calendar day — the coverage dates and the expiry status follow it. 048 (MVP v1.46 §7): also the
 * bound of a date of birth; `now` lets a test stand at 00:30 in Riyadh.
 */
export const organizationToday = async (organization_id: string, now: Date = new Date()) =>
  dateInZone(now, (await repo.findOrganizationTimezone(organization_id))?.timezone ?? 'UTC');

const assertPatient = async (patientId: string, organization_id: string) => {
  if (!(await patientRepository.findRecord(patientId, organization_id))) throw notFound('errors.patient_not_found');
};

/** 021's rule refusals answer 422, field by field; one failure lends the envelope its own message. */
const refusal = (failures: CoverageFailure[]) => new AppError(422, failures.length === 1 ? failures[0].key : 'errors.validation_error', failures);

const dataOf = (coverage: NormalisedCoverage, recorded_by: string): repo.CoverageData => ({
  ...coverage,
  card_expiry: coverage.card_expiry ? parseDate(coverage.card_expiry) : null,
  recorded_by,
});

type Changes = Record<string, { before: unknown; after: unknown }>;

/** A new coverage's audit entry lists what was recorded. */
const recordedValues = (coverage: NormalisedCoverage, today: string): Changes => {
  const changes: Changes = {};
  for (const [field, value] of Object.entries(coverage)) if (value !== null) changes[field] = { before: null, after: value };
  changes.valid_from = { before: null, after: today };
  return changes;
};

const audit = (action: 'create' | 'update', coverageId: string, actor: CoverageActor, meta: RequestMeta, changes: Changes) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action,
    entity_type: COVERAGE_ENTITY_TYPE,
    entity_id: coverageId,
    description: auditService.describe(action, COVERAGE_ENTITY_TYPE, coverageId),
    changes,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

/**
 * 037 (MVP v1.33 §7 rule 13, owner decision D3): an insurance coverage needs the patient's ID number and its type — insurers match
 * the document. Either may come with the coverage request (then it is saved on the patient in the same transaction); missing on both
 * sides → 422 `coverage.id_required` on each missing field.
 */
const identityFor = async (patientId: string, body: Record<string, unknown>) => {
  const stored = await repo.findIdentity(patientId);
  const before = { national_id: stored?.national_id ?? null, national_id_type: stored?.national_id_type ?? null };
  const sentId = typeof body.national_id === 'string' && body.national_id.trim() ? body.national_id.trim() : null;
  const sentType = typeof body.national_id_type === 'string' ? (body.national_id_type as repo.IdentityUpdate['national_id_type']) : null;
  const national_id = sentId ?? before.national_id;
  const national_id_type = sentType ?? before.national_id_type;
  const missing = [...(national_id ? [] : ['national_id']), ...(national_id_type ? [] : ['national_id_type'])];
  if (missing.length) throw new AppError(422, 'coverage.id_required', missing.map((field) => ({ field, key: 'coverage.id_required' })));
  const changed = national_id !== before.national_id || national_id_type !== before.national_id_type;
  return { before, update: changed ? { national_id: national_id as string, national_id_type: national_id_type as repo.IdentityUpdate['national_id_type'] } : undefined };
};

/** The patient's ID saved with a coverage is a patient update in the audit log (§17), as an edit of the patient would be. */
const auditIdentity = (patientId: string, before: { national_id: string | null; national_id_type: string | null }, after: repo.IdentityUpdate, actor: CoverageActor, meta: RequestMeta) => {
  const changes: Changes = {};
  if (before.national_id !== after.national_id) changes.national_id = { before: before.national_id, after: after.national_id };
  if (before.national_id_type !== after.national_id_type) changes.national_id_type = { before: before.national_id_type, after: after.national_id_type };
  return auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'patient',
    entity_id: patientId,
    description: auditService.describe('update', 'patient', patientId),
    changes,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
};

// ---- routes -------------------------------------------------------------------------------------------------

/** `GET /patients/:id/coverage` — the current coverage with its status, or `null` (the file is cash). */
export const currentCoverage = async (patientId: string, organization_id: string): Promise<Coverage | null> => {
  await assertPatient(patientId, organization_id);
  const row = await repo.findCurrent(patientId);
  return row ? toCoverage(row, await organizationToday(organization_id)) : null;
};

/** `GET /patients/:id/coverages` — every coverage, newest first, with who recorded it. */
export const coverageHistory = async (patientId: string, organization_id: string) => {
  await assertPatient(patientId, organization_id);
  const [rows, today] = await Promise.all([repo.findHistory(patientId), organizationToday(organization_id)]);
  return { items: rows.map((row) => toCoverage(row, today)) };
};

/**
 * `PUT /patients/:id/coverage` — records a new current coverage. The fields of other file types are dropped; the
 * rules of its own are checked (422 per field), and an insurance company must be an active one of the organisation
 * (`coverage.company_inactive`; another organisation's or an unknown id: `coverage.company_unknown`).
 */
export const saveCoverage = async (patientId: string, body: Record<string, unknown>, actor: CoverageActor, meta: RequestMeta = NO_META): Promise<Coverage> => {
  await assertPatient(patientId, actor.organization_id);
  const coverage = normaliseCoverage(body as unknown as CoverageInput);
  const failures = coverageFailures(coverage);
  if (failures.length) throw refusal(failures);

  if (coverage.insurance_company_id) {
    const company = await insuranceCompanyService.findForOrganization(coverage.insurance_company_id, actor.organization_id);
    if (!company) throw refusal([{ field: 'insurance_company_id', key: 'coverage.company_unknown' }]);
    if (!company.is_active) throw refusal([{ field: 'insurance_company_id', key: 'coverage.company_inactive' }]);
  }

  const identity = coverage.file_type === 'insurance' ? await identityFor(patientId, body) : undefined;

  const today = await organizationToday(actor.organization_id);
  const { previous, created } = await repo.replaceCurrent(patientId, dataOf(coverage, actor.id), parseDate(today), identity?.update);
  if (identity?.update) await auditIdentity(patientId, identity.before, identity.update, actor, meta);
  await audit('create', created.id, actor, meta, recordedValues(coverage, today));
  if (previous) {
    await audit('update', previous.id, actor, meta, {
      is_current: { before: true, after: false },
      valid_to: { before: dayOrNull(previous.valid_to), after: today },
    });
  }
  return toCoverage(created, today);
};

/**
 * 022 research R5 (MVP v1.17 §12 rule 15): the coverage in force on `day` (`YYYY-MM-DD`), with its status that day, or
 * `null` (the file was cash). Billing snapshots it on the encounter day, never the current one.
 */
export const coverageOn = async (patientId: string, organization_id: string, day: string): Promise<Coverage | null> => {
  await assertPatient(patientId, organization_id);
  const row = await repo.findOn(patientId, parseDate(day));
  return row ? toCoverage(row, day) : null;
};
