import { AppError, notFound } from '../../shared/errors';
import { coverageFailures, coverageStatus, normaliseCoverage, type CoverageFailure, type CoverageInput, type NormalisedCoverage } from '../../shared/coverage';
import { personRef } from '../../shared/person';
import { isoDate, nowInZone, parseDate } from '../../shared/time';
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

/** The organisation's calendar day — the coverage dates and the expiry status follow it. */
export const organizationToday = async (organization_id: string) =>
  nowInZone((await repo.findOrganizationTimezone(organization_id))?.timezone ?? 'UTC').date;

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

  const today = await organizationToday(actor.organization_id);
  const { previous, created } = await repo.replaceCurrent(patientId, dataOf(coverage, actor.id), parseDate(today));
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
