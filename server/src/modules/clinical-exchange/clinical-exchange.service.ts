import { randomUUID } from 'crypto';
import type { AuthUser } from '../../middleware/auth.middleware';
import * as permissionService from '../permission/permission.service';
import * as auditService from '../audit/audit.service';
import * as repo from './clinical-exchange.repository';
import { notFound, forbidden, conflict, AppError } from '../../shared/errors';
import { addDays, nowInZone, parseDate, startOfDayInZone, zonedDateTime } from '../../shared/time';
import {
  BUSINESS_REPORT, PRINTABLE_TABS_BY_SCOPE, REPORT_KIND_PERMISSION, isNonPatientKind,
  type CohortFormat, type CohortKind, type ExportFormat, type ExportPart, type PrintableTab, type ReportFormat, type ReportKind,
} from './clinical-exchange.constants';
import { anonymise, randomDateShiftDays, shiftDateText } from './anonymise';
import { toFhirBundle } from './fhir';
import { toCsv } from './csv';
import { TEETH, toothInBothNotations } from '../../shared/teeth';
import * as dentalService from '../dental/dental.service';
import * as branchService from '../branch/branch.service';
import { REST_KIND } from '../visit-document/visit-document.constants';
import { getOne as getVisitDocument } from '../visit-document/visit-document.service';

export interface ReportEventInput {
  kind: ReportKind;
  /** Every kind but `business_report` (a printed *Reports* tab is about no patient). */
  patient_id?: string;
  subject_id?: string | null;
  format: ReportFormat;
  /** `business_report` only: the tab printed and its period. */
  report?: PrintableTab;
  from?: string | null;
  to?: string | null;
}

/** The Reports Read qualifier as a report scope (`all`, the accountant's `financial`, anything else the doctor's `summary`). */
const reportScopeOf = (scope: string | null | undefined): keyof typeof PRINTABLE_TABS_BY_SCOPE =>
  scope === 'all' || scope === 'financial' ? scope : 'summary';

/**
 * 025 (MVP v1.20 §15 rule 15; research R9): a printed *Reports* tab — Reports Read with the tab rule of the caller's scope
 * (R5: the accountant prints the money tabs, the doctor everything but the outstanding list), no patient look-up; the
 * `print` entry is the organisation's report (`entity_type report`, `entity_id` the organisation) with the tab and its
 * period. The tab's own figures are read through `GET /reports/*`, which applies the same scope.
 */
const recordBusinessReport = async (user: AuthUser, grantScope: string | null | undefined, input: ReportEventInput) => {
  const report = input.report as PrintableTab;
  if (!PRINTABLE_TABS_BY_SCOPE[reportScopeOf(grantScope)].includes(report)) throw forbidden('errors.forbidden');
  const period = input.from || input.to ? ` ${input.from ?? ''}..${input.to ?? ''}` : '';
  await auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_id: user.id,
    action: 'print',
    entity_type: 'report',
    entity_id: user.organization_id,
    description: `print ${report} report (${input.format})${period}`,
  });
};

/**
 * v1.63.16 (062 FR-052): the cash summary, a collections slip and a cash count slip are about no patient: the grant of the kind was checked (Payments Read / Cash Counts Read, as the
 * screens), and the audit `print` entry names the kind and, when the client names one, the subject (the cash count, the cashier) - never a patient.
 */
const recordMoneyDocument = async (user: AuthUser, grantScope: string | null | undefined, input: ReportEventInput) => {
  // A personal payment-read grant may print the user's own collection slip, but the cash summary
  // aggregates the whole clinic and remains limited to full financial readers.
  if (input.kind === 'cash_summary' && grantScope !== 'all' && grantScope !== 'financial') throw forbidden('errors.forbidden');
  await auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_id: user.id,
    action: 'print',
    entity_type: 'report',
    entity_id: input.subject_id ?? user.organization_id,
    description: `print ${input.kind} report (${input.format})`,
  });
};

const timezoneOf = async (organization_id: string): Promise<string> => (await repo.findOrganizationTimezone(organization_id))?.timezone ?? 'Asia/Riyadh';

/** The clinic's own day, for the name of a file it exports (#975). */
export const exportDay = async (organization_id: string): Promise<string> => nowInZone(await timezoneOf(organization_id)).date;

/**
 * contracts/endpoints.md `POST /report-events` — any signed-in user who may read the subject.
 * Checks the read grant the kind needs (dental_chart/perio_chart/encounters:read), confirms the
 * patient is in the caller's organisation, then records the audit `print` entry (no persisted row:
 * printing/saving a report creates no entity of its own).
 */
export const recordReportEvent = async (user: AuthUser, input: ReportEventInput) => {
  const required = REPORT_KIND_PERMISSION[input.kind];
  const permissions = await permissionService.effectivePermissions(user.id);
  if (!permissions) throw forbidden('errors.account_inactive');
  const grant = permissions.find((p) => p.resource === required.resource && p.action === required.action);
  if (!grant) throw forbidden('errors.forbidden');
  if (input.kind === BUSINESS_REPORT) return recordBusinessReport(user, grant.scope, input);
  if (isNonPatientKind(input.kind)) return recordMoneyDocument(user, grant.scope, input);

  const patientId = input.patient_id as string;
  const patient = await repo.findPatient(patientId, user.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');

  if (input.kind === REST_KIND) {
    if (!input.subject_id) throw notFound('visit_document.not_found');
    const read = permissions.find((p) => p.resource === 'visit_documents' && p.action === 'read');
    const scope = (read ?? grant).scope === 'all' ? 'all' : 'own';
    const document = await getVisitDocument(input.subject_id, user, scope, !!read);
    if (document.kind !== REST_KIND || document.patient.id !== patientId) throw notFound('visit_document.not_found');
  }

  const entityId = input.subject_id ?? patientId;
  await auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_id: user.id,
    action: 'print',
    entity_type: 'report_event',
    entity_id: entityId,
    description: `print ${input.kind} report (${input.format}) for patient ${patientId}`,
  });
};

// ---- US14 export ------------------------------------------------------------------------------

export interface ExportQuery {
  format: ExportFormat;
  parts: ExportPart[];
  anonymise: boolean;
}

const toIso = (d: Date | string | null | undefined) => (d == null ? null : d instanceof Date ? d.toISOString() : d);

/** Resolves whether this caller may run the export, and whether it must stay anonymised regardless
 * of what was asked (research R29): Owner/Admin hold `clinical_data:export` (may ask for identified
 * data); a doctor only holds `clinical_data:export_anonymised` scoped `own` (always anonymised, and
 * only for their own patients). */
const resolveExportAccess = async (user: AuthUser, patientId: string, wantsIdentified: boolean) => {
  // 028 (P33): the single-patient export stays available when `clinical.exchange` is off.
  const permissions = await permissionService.effectivePermissions(user.id, { ignoreEntitlements: true });
  if (!permissions) throw forbidden('errors.account_inactive');
  const fullGrant = permissions.find((p) => p.resource === 'clinical_data' && p.action === 'export');
  const anonGrant = permissions.find((p) => p.resource === 'clinical_data' && p.action === 'export_anonymised');
  if (!fullGrant && !anonGrant) throw forbidden('errors.forbidden');

  if (wantsIdentified) {
    if (!fullGrant) throw forbidden('errors.forbidden');
    return { mustAnonymise: false };
  }

  if (fullGrant) return { mustAnonymise: false }; // owner/admin may ask for anonymise=true too, handled by the caller
  // Only the anonymised grant: must be own-scoped.
  if (anonGrant!.scope === 'own') {
    const own = await repo.hasEncounterAsProvider(patientId, user.id);
    if (!own) throw forbidden('errors.forbidden');
  }
  return { mustAnonymise: true };
};

/**
 * Audit CLN-06 / C4-08: a tooth in a file is written in both notations, each in its own labelled column - the stored number mixes Universal 1-32 with
 * FDI 51-85 for baby teeth, so a bare `tooth` column could be read the wrong way (wrong-tooth risk). Universal is the letter for a baby tooth.
 */
const teethColumns = (stored: number) => ({ tooth_fdi: TEETH.get(stored)?.fdi ?? stored, tooth_universal: TEETH.get(stored)?.universal_label ?? String(stored) });

/** Audit C4-20: an anonymised file moves every date by the one number of days chosen for the export (0 = an identified file, dates as they are). */
const shifted = (value: string | null, days: number): string | null => (value && days !== 0 ? shiftDateText(value, days) : value);

const rowsFromConditions = (conditions: Awaited<ReturnType<typeof repo.findConditionsForPatient>>, days: number) =>
  conditions.map((c) => ({
    ...teethColumns(c.tooth_record.tooth_number),
    condition: c.condition,
    severity: c.severity,
    surfaces: c.surfaces,
    status: c.status,
    diagnosed_at: shifted(toIso(c.diagnosed_at), days),
  }));

const rowsFromProcedures = (procedures: Awaited<ReturnType<typeof repo.findProceduresForPatient>>, days: number) =>
  procedures.map((p) => ({
    ...teethColumns(p.tooth_record.tooth_number),
    kind: p.kind,
    surfaces: p.surfaces,
    performed_at: shifted(toIso(p.performed_at), days),
  }));

/** 062 FR-040: the periodontal part of the flat file (JSON, CSV, XLSX) - one row per saved site, with the tooth in both notations; the FHIR bundle always carried it. */
const rowsFromPerio = (exams: Awaited<ReturnType<typeof repo.findPerioExamsForPatient>>, days: number) =>
  exams.flatMap((exam) =>
    exam.teeth.flatMap((tooth) =>
      tooth.sites.map((site) => ({
        ...teethColumns(tooth.tooth_number),
        exam_date: shifted(toIso(exam.exam_date), days),
        site: site.site,
        mobility: tooth.mobility,
        probing_depth: site.probing_depth,
        recession: site.gingival_margin,
        bleeding: site.bleeding,
      }))
    )
  );

export const exportPatient = async (user: AuthUser, patientId: string, query: ExportQuery) => {
  const wantsIdentified = query.anonymise === false;
  const { mustAnonymise } = await resolveExportAccess(user, patientId, wantsIdentified);
  const shouldAnonymise = mustAnonymise || query.anonymise !== false;

  const patient = await repo.findPatientFull(patientId, user.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');

  const conditions = query.parts.includes('chart') ? await repo.findConditionsForPatient(patientId) : [];
  const procedures = query.parts.includes('chart') ? await repo.findProceduresForPatient(patientId) : [];
  const perioExams = query.parts.includes('perio') ? await repo.findPerioExamsForPatient(patientId) : [];
  // C4-20: one shift for the whole file, whatever its format, so intervals survive and exact days do not.
  const dateShiftDays = shouldAnonymise ? randomDateShiftDays() : 0;

  let payload: unknown;
  if (query.format === 'fhir') {
    payload = toFhirBundle({
      patient,
      conditions: conditions.map((c) => ({
        id: c.id,
        tooth_number: c.tooth_record.tooth_number,
        condition: c.condition,
        severity: c.severity,
        surfaces: c.surfaces,
        diagnosed_at: toIso(c.diagnosed_at),
        status: c.status,
      })),
      procedures: procedures.map((p) => ({
        id: p.id,
        tooth_number: p.tooth_record.tooth_number,
        kind: p.kind,
        surfaces: p.surfaces,
        performed_at: toIso(p.performed_at),
      })),
      perioExams: perioExams.map((e) => ({
        id: e.id,
        exam_date: toIso(e.exam_date) as string,
        teeth: e.teeth.map((t) => ({
          tooth_number: t.tooth_number,
          mobility: t.mobility,
          sites: Object.fromEntries(
            t.sites.map((s) => [s.site, { probing_depth: s.probing_depth, recession: s.gingival_margin, bleeding: s.bleeding }])
          ),
        })),
      })),
      anonymise: shouldAnonymise,
      dateShiftDays,
    });
  } else {
    const plain = [...rowsFromConditions(conditions, dateShiftDays), ...rowsFromProcedures(procedures, dateShiftDays), ...rowsFromPerio(perioExams, dateShiftDays)];
    // Audit CLN-06 / C4-08: an identified file names its patient (the file number, no name) so a saved copy can be tied back; an anonymised one stays without.
    const rows = shouldAnonymise ? plain : plain.map((row) => ({ patient_number: patient.patient_number, ...row }));
    payload = rows;
    // Audit 2026-10-19 (2026-10 review F1): the formula guard every other CSV export already uses.
    if (query.format === 'csv') payload = toCsv(rows, { guardFormulas: true });
  }

  await auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_id: user.id,
    action: 'export',
    entity_type: 'patient',
    entity_id: patientId,
    description: `export patient ${patientId} (${query.format})`,
    changes: { format: query.format, parts: query.parts, anonymised: shouldAnonymise } as never,
  });

  return { format: query.format, payload, anonymised: shouldAnonymise, patient_number: patient.patient_number };
};

export const exportPerioQr = async (user: AuthUser, perioExamId: string) => {
  const permissions = await permissionService.effectivePermissions(user.id);
  if (!permissions) throw forbidden('errors.account_inactive');
  const hasGrant = permissions.some((p) => p.resource === 'clinical_data' && (p.action === 'export' || p.action === 'export_anonymised'));
  if (!hasGrant) throw forbidden('errors.forbidden');

  const exam = await repo.findPerioExamById(perioExamId, user.organization_id);
  if (!exam) throw notFound('errors.perio_exam_not_found');

  // Always anonymised (FR-090): digits-only payload derived from the readings, carrying no identifier.
  const digits: number[] = [];
  for (const tooth of exam.teeth) {
    digits.push(tooth.tooth_number % 100, tooth.mobility ?? 0);
    for (const site of tooth.sites) {
      digits.push(site.probing_depth ?? 0, site.gingival_margin ?? 0, site.bleeding ? 1 : 0);
    }
  }
  const payload = digits.map((d) => String(Math.abs(Math.trunc(d))).padStart(2, '0')).join('') || '00';

  await auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_id: user.id,
    action: 'export',
    entity_type: 'perio_exam',
    entity_id: perioExamId,
    description: `export perio exam ${perioExamId} (qr)`,
    changes: { format: 'qr', parts: ['perio'], anonymised: true } as never,
  });

  return { payload };
};

export interface CohortExportInput {
  kind: CohortKind;
  from: string;
  to: string;
  format: CohortFormat;
  /** Perio kinds only: one exam type. */
  exam_type?: string;
}

/** The month a clinical event happened in ("2026-10") - an anonymised file never carries the exact day (a birth date is already reduced to the year). */
const monthOf = (d: Date | string | null | undefined) => toIso(d)?.slice(0, 7) ?? null;

/** The clinic's month of an instant (a condition or procedure): 00:30 Riyadh on 1 March is 28 February in UTC, but it belongs to March, as the range counts it. */
const monthInZone = (d: Date, timeZone: string) => zonedDateTime(d, timeZone).date.slice(0, 7);

type CohortPatient = { id: string; date_of_birth: Date | null; gender: string | null };

/** One pseudonym per patient inside one file, so the rows of one patient can be followed without naming them; a new file gets new tokens. */
const cohortPseudonyms = () => {
  const known = new Map<string, { patient_token: string; birth_year: number | null; gender: string | null }>();
  return (patient: CohortPatient) => {
    let entry = known.get(patient.id);
    if (!entry) {
      const anon = anonymise({ date_of_birth: patient.date_of_birth, gender: patient.gender });
      entry = { patient_token: anon.patient_token, birth_year: anon.birth_year, gender: patient.gender };
      known.set(patient.id, entry);
    }
    return entry;
  };
};

/** Audit F-004 (D20, MVP v1.61.5 section 10 X2): the cohort file holds the chart and periodontal content, always anonymised. */
const cohortRows = async (user: AuthUser, input: CohortExportInput): Promise<Record<string, unknown>[]> => {
  // The range is the clinic's own calendar days (from the start of the first to the end of the last): a condition or procedure is an instant, so the
  // bounds are the start of the first day and the start of the day after the last, in the organisation's time zone; a perio exam date is a plain date.
  const timezone = await timezoneOf(user.organization_id);
  const firstDay = input.from.slice(0, 10);
  const lastDay = input.to.slice(0, 10);
  const from = startOfDayInZone(firstDay, timezone);
  const to = startOfDayInZone(addDays(lastDay, 1), timezone);
  const who = cohortPseudonyms();

  if (input.kind === 'chart') {
    const [conditions, procedures] = await Promise.all([
      repo.findCohortConditions(user.organization_id, from, to),
      repo.findCohortProcedures(user.organization_id, from, to),
    ]);
    return [
      ...conditions.map((c) => ({
        ...who(c.tooth_record.dental_chart.patient),
        entry: 'condition',
        ...teethColumns(c.tooth_record.tooth_number),
        name: c.condition,
        severity: c.severity,
        surfaces: c.surfaces,
        status: c.status,
        month: monthInZone(c.diagnosed_at, timezone),
      })),
      ...procedures.map((p) => ({
        ...who(p.tooth_record.dental_chart.patient),
        entry: 'procedure',
        ...teethColumns(p.tooth_record.tooth_number),
        name: p.kind,
        severity: null,
        surfaces: p.surfaces,
        status: null,
        month: monthInZone(p.performed_at, timezone),
      })),
    ];
  }

  const exams = await repo.findCohortPerioExams(user.organization_id, parseDate(firstDay), parseDate(lastDay), input.exam_type);
  if (input.kind === 'perio') {
    return exams.flatMap((exam) =>
      exam.teeth.flatMap((tooth) =>
        tooth.sites.map((site) => ({
          ...who(exam.patient),
          exam_type: exam.exam_type,
          month: monthOf(exam.exam_date),
          ...teethColumns(tooth.tooth_number),
          mobility: tooth.mobility,
          site: site.site,
          probing_depth: site.probing_depth,
          recession: site.gingival_margin,
          bleeding: site.bleeding,
        }))
      )
    );
  }
  // stability: one row per exam, the figures stored at completion.
  return exams.map((exam) => ({
    ...who(exam.patient),
    exam_type: exam.exam_type,
    month: monthOf(exam.exam_date),
    ...Object.fromEntries(
      Object.entries((exam.summary ?? {}) as Record<string, unknown>).filter(([, v]) => v === null || ['number', 'string', 'boolean'].includes(typeof v))
    ),
  }));
};

export const exportCohort = async (user: AuthUser, input: CohortExportInput) => {
  const rows = await cohortRows(user, input);

  await auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_id: user.id,
    action: 'export',
    entity_type: 'cohort',
    entity_id: user.branch_id,
    description: `export cohort ${input.kind} (${input.format})`,
    changes: {
      kind: input.kind,
      format: input.format,
      anonymised: true,
      patient_count: new Set(rows.map((r) => r.patient_token)).size,
      row_count: rows.length,
      ...(input.exam_type ? { exam_type: input.exam_type } : {}),
    } as never,
  });

  const payload = input.format === 'csv' ? toCsv(rows, { guardFormulas: true }) : rows;
  return { format: input.format, payload };
};

// ---- US14 import -------------------------------------------------------------------------------

export type ImportItemKind = 'condition' | 'procedure';

export interface ImportItem {
  id: string;
  kind: ImportItemKind;
  summary: string;
  mappable: boolean;
  reason?: string;
  resource?: Record<string, unknown>;
  toothNumber?: number;
  conditionType?: string;
  accepted?: boolean;
  result_id?: string | null;
}

const ICD_TO_CONDITION: Record<string, string> = {
  'K02.9': 'caries',
  'K02': 'caries',
  'K03.6': 'calculus',
  'K05.0': 'periodontitis',
};

const isoToothNumber = (resource: Record<string, unknown>): number | undefined => {
  // Condition.bodySite is 0..* per FHIR R4; Procedure/Observation senders may still emit a single
  // CodeableConcept. Accept both shapes.
  const bodySiteValue = resource.bodySite as
    | { coding?: Array<{ system: string; code: string }> }
    | Array<{ coding?: Array<{ system: string; code: string }> }>
    | undefined;
  const bodySite = Array.isArray(bodySiteValue) ? bodySiteValue[0] : bodySiteValue;
  const coding = bodySite?.coding ?? [];
  const iso = coding.find((c) => c.system === 'urn:iso:std:iso:3950')?.code;
  if (!iso) return undefined;
  const n = Number(iso);
  for (const info of TEETH.values()) {
    if (info.fdi === n && info.dentition === 'permanent') return info.number;
    if (info.dentition === 'deciduous' && info.number === n) return info.number;
  }
  return undefined;
};

const mapConditionResource = (resource: Record<string, unknown>): ImportItem => {
  const id = (resource.id as string) ?? randomUUID();
  const code = resource.code as { coding?: Array<{ system: string; code: string }> } | undefined;
  const icd = code?.coding?.find((c) => c.system === 'http://hl7.org/fhir/sid/icd-10-cm')?.code;
  const toothNumber = isoToothNumber(resource);
  const conditionType = icd ? ICD_TO_CONDITION[icd] : undefined;

  if (!conditionType || toothNumber == null) {
    return {
      id,
      kind: 'condition',
      summary: `Condition ${icd ?? 'unknown code'} on tooth ${toothNumber == null ? '?' : toothInBothNotations(toothNumber)}`,
      mappable: false,
      reason: !conditionType ? 'Unrecognised code system' : 'Unrecognised tooth coding',
      resource,
    };
  }

  return {
    id,
    kind: 'condition',
    summary: `${conditionType} on tooth ${toothInBothNotations(toothNumber)}`,
    mappable: true,
    resource,
    toothNumber,
    conditionType,
  };
};

const patientMatches = (resource: Record<string, unknown> | undefined, target: { first_name: string; last_name: string }) => {
  if (!resource) return true;
  const name = (resource.name as Array<{ family?: string; given?: string[] }> | undefined)?.[0];
  if (!name) return true;
  const family = (name.family ?? '').trim().toLowerCase();
  const given = (name.given?.[0] ?? '').trim().toLowerCase();
  if (!family && !given) return true;
  return family === target.last_name.trim().toLowerCase() && given === target.first_name.trim().toLowerCase();
};

export const previewImport = async (user: AuthUser, patientId: string, file: { buffer: Buffer; originalname: string }) => {
  const patient = await repo.findPatient(patientId, user.organization_id);
  if (!patient || !branchService.worksIn(patient.branch_id)) throw notFound('errors.patient_not_found');

  let bundle: Record<string, unknown>;
  try {
    bundle = JSON.parse(file.buffer.toString('utf8'));
  } catch {
    throw new AppError(422, 'exchange.invalid_fhir', { code: 'exchange.invalid_fhir' });
  }
  if (bundle.resourceType !== 'Bundle' || bundle.type !== 'collection' || !Array.isArray(bundle.entry)) {
    throw new AppError(422, 'exchange.invalid_fhir', { code: 'exchange.invalid_fhir' });
  }

  const entries = bundle.entry as Array<{ resource?: Record<string, unknown> }>;
  const patientResource = entries.find((e) => e.resource?.resourceType === 'Patient')?.resource;
  const fullPatient = await repo.findPatientFull(patientId, user.organization_id);
  const patientMismatch = fullPatient ? !patientMatches(patientResource, fullPatient) : false;

  const items: ImportItem[] = [];
  for (const entry of entries) {
    const resource = entry.resource;
    if (!resource) continue;
    if (resource.resourceType === 'Condition') items.push(mapConditionResource(resource));
    if (resource.resourceType === 'Procedure') {
      const toothNumber = isoToothNumber(resource);
      items.push({
        id: (resource.id as string) ?? randomUUID(),
        kind: 'procedure',
        summary: `Procedure on tooth ${toothNumber == null ? '?' : toothInBothNotations(toothNumber)}`,
        mappable: false,
        reason: 'Unsupported procedure mapping',
        resource,
      });
    }
  }

  const row = await repo.createImport({
    patient_id: patientId,
    branch_id: patient.branch_id,
    imported_by: user.id,
    file_name: file.originalname,
    format: 'fhir_r4',
    status: 'previewed',
    items: items as unknown as object,
    patient_mismatch: patientMismatch,
  });

  await auditService.record({
    organization_id: user.organization_id,
    branch_id: patient.branch_id,
    user_id: user.id,
    action: 'create',
    entity_type: 'clinical_import',
    entity_id: row.id,
    description: `preview clinical import for patient ${patientId}`,
  });

  return { id: row.id, status: row.status, items, patient_mismatch: patientMismatch };
};

export const applyImport = async (
  user: AuthUser,
  importId: string,
  body: { item_ids: string[]; confirm_mismatch?: boolean }
) => {
  const row = await repo.findImportById(importId, user.organization_id);
  if (!row || !branchService.worksIn(row.branch_id)) throw notFound('errors.clinical_import_not_found');
  if (row.status !== 'previewed') throw conflict('errors.conflict');
  if (row.patient_mismatch && body.confirm_mismatch !== true) {
    throw new AppError(422, 'exchange.mismatch_confirmation_required', { code: 'exchange.mismatch_confirmation_required' });
  }

  const patient = await repo.findPatientFull(row.patient_id, user.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  const result = await repo.applyImportAtomically({
    id: row.id,
    organization_id: user.organization_id,
    user_id: user.id,
    confirm_mismatch: body.confirm_mismatch === true,
    item_ids: body.item_ids ?? [],
    chart_type: dentalService.defaultChartType(patient.date_of_birth, new Date()),
    allowed_branch_ids: branchService.allowedBranchIds(),
  });
  if (result.kind === 'not_found') throw notFound('errors.clinical_import_not_found');
  if (result.kind === 'not_previewed') throw conflict('errors.conflict');
  if (result.kind === 'mismatch') {
    throw new AppError(422, 'exchange.mismatch_confirmation_required', { code: 'exchange.mismatch_confirmation_required' });
  }

  if (result.chart_created) {
    await auditService.record({
      organization_id: user.organization_id,
      branch_id: result.branch_id,
      user_id: user.id,
      action: 'create',
      entity_type: 'dental_chart',
      entity_id: result.chart_id,
      description: 'clinical import apply',
    });
  }

  await auditService.record({
    organization_id: user.organization_id,
    branch_id: result.branch_id,
    user_id: user.id,
    action: 'update',
    entity_type: 'clinical_import',
    entity_id: result.row.id,
    description: `apply clinical import ${row.id}`,
  });

  return { id: result.row.id, status: result.row.status, items: result.items };
};

export const discardImport = async (user: AuthUser, importId: string) => {
  const result = await repo.discardImportAtomically(importId, user.organization_id, branchService.allowedBranchIds());
  if (result.kind === 'not_found') throw notFound('errors.clinical_import_not_found');
  if (result.kind === 'not_previewed') throw conflict('errors.conflict');

  await auditService.record({
    organization_id: user.organization_id,
    branch_id: result.branch_id,
    user_id: user.id,
    action: 'update',
    entity_type: 'clinical_import',
    entity_id: result.row.id,
    description: `discard clinical import ${result.row.id}`,
  });

  return { id: result.row.id, status: result.row.status, items: result.row.items as unknown as ImportItem[] };
};
