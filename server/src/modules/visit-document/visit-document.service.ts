import { AppError, conflict, forbidden, notFound, validationError } from '../../shared/errors';
import { selectedAssets, type AssetSelection } from '../user/provider-assets.service';
import { dateInZone, isoDate } from '../../shared/time';
import { padSequence, yearlySequenceName } from '../../shared/sequence';
import type { AuthUser } from '../../middleware/auth.middleware';
import * as auditService from '../audit/audit.service';
import { worksIn } from '../branch/branch.service';
import * as documentService from '../document/document.service';
import * as encounterService from '../encounter/encounter.service';
import * as intakeService from '../intake/intake.service';
import * as permissionService from '../permission/permission.service';
import { assertEncounterProviderResponsible } from '../care-episode/care-episode.policy';
import * as prescriptionRepo from '../prescription/prescription.repository';
import * as prescriptionService from '../prescription/prescription.service';
import * as repo from './visit-document.repository';
import {
  BODY_MAX, BODY_MIN, EMBEDDABLE_MIME_TYPES, ENTITY_TYPE, MAX_IMAGE_BYTES, NOT_A_SICK_LEAVE_AR, NOT_A_SICK_LEAVE_EN, NUMBER_PREFIX, NUMBER_WIDTH, SEQUENCE_BASE,
  REST_FIXED_LINE, REST_KIND, TEMPLATE_ENTITY_TYPE, TEMPLATE_MAX, type DocumentKind, type TemplateKind,
} from './visit-document.constants';
import { followUpOf, hasStatementSlot, prefillFromVisit, renderWording, statementIn, windowOpen } from './visit-document.rules';
import { medicalRestTemplate, medicalRestTemplatesFor } from './medical-rest-templates';

/**
 * v1.63.14 (MVP §29): the medical report (issued, numbered, signed, immutable), the review notice and the detailed doctor's report (printed from the live visit, nothing recorded
 * but the print), and the clinic's wording of the first two. The visit module never imports this one (one-way: this module reads visits through the encounter service and
 * registers its own timeline). The sick leave is NOT built (VD4, VD8). Every rule of §29.2 lives here.
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
  /** 028: a support session's id - visit documents are never written in one (VD1). */
  sid?: string;
}
export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}
const NO_META: RequestMeta = { ip_address: null, user_agent: null };

/** `own` = §20 qualifier (a): the visits the caller provides. */
export type Scope = 'all' | 'own';
/** How the caller reads visits (the visit list follows the visit's own read). */
export interface VisitAccess {
  scope: Scope;
  widen: boolean;
}

const nameOf = (u: { id: string; first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null } | null) =>
  u ? { id: u.id, name: `${u.first_name} ${u.last_name}`.trim(), name_ar: u.first_name_ar ? `${u.first_name_ar} ${u.last_name_ar ?? ''}`.trim() : null } : null;

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

const refuseSupportSession = (actor: Actor) => {
  if (actor.sid) throw new AppError(403, 'errors.support_session_read_only');
};

// ---- presenters ---------------------------------------------------------------------------------------------------------

export const toDocument = (row: repo.DocumentRow) => ({
  id: row.id,
  kind: row.kind,
  status: row.status,
  number: row.number,
  issued_at: row.issued_at,
  branch_id: row.branch_id,
  patient: { id: row.patient.id, patient_number: row.patient.patient_number, ...nameOf(row.patient) },
  encounter: { id: row.encounter.id, encounter_number: row.encounter.encounter_number, encounter_date: isoDate(row.encounter.encounter_date), status: row.encounter.status },
  issuer: { id: row.issued_by, name: row.issuer_name, name_ar: row.issuer_name_ar, specialty: row.issuer_specialty, license_number: row.issuer_license },
  /** VD7: the wording was confirmed when this was issued - an unconfirmed one prints (and reprints) with the sample mark. */
  wording_confirmed: row.wording_confirmed,
  body_ar: row.body_ar,
  has_provider_assets: row.provider_assets_snapshot !== null,
  body_en: row.body_en,
  patient_id_number: row.patient_id_number,
  /** VD5: printed on every medical report, in both languages, and not editable. */
  fixed_line: row.kind === REST_KIND
    ? ((row.rest_template_snapshot as { disclaimer_en?: string; disclaimer_ar?: string } | null) && {
        en: (row.rest_template_snapshot as { disclaimer_en?: string }).disclaimer_en ?? REST_FIXED_LINE.en,
        ar: (row.rest_template_snapshot as { disclaimer_ar?: string }).disclaimer_ar ?? REST_FIXED_LINE.ar,
      }) ?? REST_FIXED_LINE
    : { en: NOT_A_SICK_LEAVE_EN, ar: NOT_A_SICK_LEAVE_AR },
  ...(row.kind === REST_KIND && {
    rest_start: row.rest_start && isoDate(row.rest_start),
    rest_end: row.rest_end && isoDate(row.rest_end),
    rest_letterhead: row.rest_letterhead,
    rest_template: row.rest_template_snapshot,
  }),
  cancelled: row.status === 'cancelled' ? { at: row.cancelled_at, by: nameOf(row.canceller), reason: row.cancel_reason } : null,
  supersedes_id: row.supersedes_id,
  superseded_by: row.superseded_by ? { id: row.superseded_by.id, number: row.superseded_by.number } : null,
  created_at: row.created_at,
});

export const toTemplate = (row: repo.TemplateRow) => ({
  kind: row.kind,
  body_en: row.body_en,
  body_ar: row.body_ar,
  is_seed: row.is_seed,
  confirmed: row.confirmed_at !== null,
  confirmed_at: row.confirmed_at,
  confirmed_by: row.confirmed_by,
  updated_at: row.updated_at,
});

type Letterhead = Awaited<ReturnType<typeof letterheadOf>>;

/** VD9: the print's letterhead and patient box (the logo is read by any member from `/organizations/:id/logo`). */
export const letterheadOf = async (organizationId: string, branchId: string, patientId: string) => {
  const [clinic, branch, patient] = await repo.findLetterhead(organizationId, branchId, patientId);
  return {
    clinic: clinic ? { id: clinic.id, name: clinic.name, name_ar: clinic.name_ar, license_number: clinic.license_number, phone: clinic.phone, has_logo: !!clinic.logo } : null,
    branch,
    patient: patient ? { ...patient, date_of_birth: patient.date_of_birth ? isoDate(patient.date_of_birth) : null } : null,
  };
};

const patientName = (letterhead: Letterhead, language: 'en' | 'ar') => {
  const p = letterhead.patient;
  if (!p) return '';
  return language === 'ar' && p.first_name_ar ? `${p.first_name_ar} ${p.last_name_ar ?? ''}`.trim() : `${p.first_name} ${p.last_name}`.trim();
};

const doctorName = (u: { first_name: string; last_name: string; first_name_ar?: string | null; last_name_ar?: string | null } | null, language: 'en' | 'ar') =>
  !u ? '' : language === 'ar' && u.first_name_ar ? `${u.first_name_ar} ${u.last_name_ar ?? ''}`.trim() : `${u.first_name} ${u.last_name}`.trim();

const clinicName = (letterhead: Letterhead, language: 'en' | 'ar') => (language === 'ar' && letterhead.clinic?.name_ar ? letterhead.clinic.name_ar : (letterhead.clinic?.name ?? ''));

// ---- templates (VD7) ----------------------------------------------------------------------------------------------------

const templateOf = async (organizationId: string, kind: TemplateKind): Promise<repo.TemplateRow> => {
  const rows = await repo.ensureTemplates(organizationId);
  const row = rows.find((t) => t.kind === kind);
  if (!row) throw notFound('visit_document.template_not_found');
  return row;
};

/** `GET /visit-document-templates`: the two templates (seeded at first use), with whether each is confirmed. */
export const listTemplates = async (actor: Actor) => (await repo.ensureTemplates(actor.organization_id)).map(toTemplate);

/** The clinic sees only the country catalog resolved from its own organization record. */
export const listMedicalRestTemplates = async (actor: Actor) => {
  const settings = await repo.findRestTemplateSelection(actor.organization_id);
  if (!settings) throw notFound('visit_document.template_not_found');
  const templates = medicalRestTemplatesFor(settings.country);
  const selectedId = medicalRestTemplate(settings.visit_document_rest_template_id, settings.country)?.id ?? templates[0]?.id ?? null;
  return { country: settings.country, templates, selected_id: selectedId };
};

/** Owner-only route: a clinic-scoped catalog choice, audited without storing mutable wording in issued documents. */
export const selectMedicalRestTemplate = async (templateId: string, actor: Actor, meta: RequestMeta = NO_META) => {
  refuseSupportSession(actor);
  const settings = await repo.findRestTemplateSelection(actor.organization_id);
  const selected = medicalRestTemplate(templateId, settings?.country);
  if (!settings || !selected) throw validationError([{ field: 'template_id', key: 'validation.invalid_value' }]);
  const beforeId = settings.visit_document_rest_template_id ?? medicalRestTemplatesFor(settings.country)[0]?.id ?? null;
  const updated = await repo.updateRestTemplateSelection(actor.organization_id, templateId);
  await auditService.record({
    organization_id: actor.organization_id, branch_id: actor.branch_id, user_id: actor.id,
    action: 'update', entity_type: TEMPLATE_ENTITY_TYPE, entity_id: actor.organization_id,
    description: 'medical rest recommendation template selected',
    changes: { medical_rest_template: { before: beforeId, after: templateId } } as never,
    ip_address: meta.ip_address, user_agent: meta.user_agent,
  });
  return { country: updated.country, templates: medicalRestTemplatesFor(updated.country), selected_id: updated.visit_document_rest_template_id };
};

const templateAudit = (actor: Actor, meta: RequestMeta, template: { id: string; kind: TemplateKind }, description: string, changes: Record<string, unknown>) =>
  void auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: TEMPLATE_ENTITY_TYPE,
    entity_id: template.id,
    description: `${description} (${template.kind})`,
    changes: changes as never,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

/**
 * `PUT /visit-document-templates/:kind` (Owner, Admin): both languages replaced; the confirmation is cleared in the same write (VD7). A medical report template must keep the
 * `{{statement}}` slot. The audit records that the wording changed and whether it had been confirmed - the text itself stays in the table.
 */
export const updateTemplate = async (kind: TemplateKind, body: { body_en: string; body_ar: string }, actor: Actor, meta: RequestMeta = NO_META) => {
  refuseSupportSession(actor);
  const before = await templateOf(actor.organization_id, kind);
  const fields = [
    ['body_en', body.body_en],
    ['body_ar', body.body_ar],
  ] as const;
  for (const [field, value] of fields) {
    if (value.trim().length === 0 || value.length > TEMPLATE_MAX) throw validationError([{ field, key: 'validation.invalid_value' }]);
    if (kind === 'medical_report' && !hasStatementSlot(value)) throw validationError([{ field, key: 'visit_document.statement_slot_missing' }]);
  }
  const updated = await repo.updateTemplate(actor.organization_id, kind, { body_en: body.body_en, body_ar: body.body_ar, updated_by: actor.id });
  templateAudit(actor, meta, updated, 'wording edited', { confirmed: { before: before.confirmed_at !== null, after: false } });
  return toTemplate(updated);
};

/** `POST /visit-document-templates/:kind/confirm` (Owner only): "I confirm this wording has been reviewed" - stamps who and when. */
export const confirmTemplate = async (kind: TemplateKind, actor: Actor, meta: RequestMeta = NO_META) => {
  refuseSupportSession(actor);
  await templateOf(actor.organization_id, kind);
  const updated = await repo.confirmTemplate(actor.organization_id, kind, actor.id);
  templateAudit(actor, meta, updated, 'wording confirmed', { confirmed: { before: null, after: true } });
  return toTemplate(updated);
};

// ---- reads --------------------------------------------------------------------------------------------------------------

const prefillLabels = { en: { complaint: 'Complaint', diagnoses: 'Diagnosis', procedures: 'Procedures done', tooth: 'tooth' }, ar: { complaint: 'الشكوى', diagnoses: 'التشخيص', procedures: 'الإجراءات', tooth: 'سن' } };

/**
 * `GET /encounters/:id/visit-documents`: the visit's issued and cancelled documents with the window state, what the caller may do at issue (VD3: provider, licence), the letterhead,
 * whether each wording is confirmed and the editable text a medical report is prefilled with (VD5).
 */
export const listForEncounter = async (encounterId: string, actor: Actor, access: VisitAccess) => {
  const visit = await encounterService.getEncounter(encounterId, actor, access.scope, access.widen);
  const timeZone = await repo.findTimezone(actor.organization_id);
  const [rows, user, letterhead, templates, restSettings] = await Promise.all([
    repo.listByEncounter(visit.id, actor.organization_id),
    repo.findUser(actor.id, actor.organization_id),
    letterheadOf(actor.organization_id, visit.branch_id, visit.patient_id),
    repo.ensureTemplates(actor.organization_id),
    repo.findRestTemplateSelection(actor.organization_id),
  ]);
  const restCatalog = medicalRestTemplatesFor(restSettings?.country);
  const selectedRestTemplate = medicalRestTemplate(restSettings?.visit_document_rest_template_id, restSettings?.country) ?? restCatalog[0] ?? null;
  const source = { chief_complaint: visit.chief_complaint, diagnoses: visit.diagnoses, procedures: visit.procedures };
  return {
    documents: rows.map(toDocument),
    encounter_date: isoDate(visit.encounter_date),
    rest_available: selectedRestTemplate !== null,
    rest_template: selectedRestTemplate,
    can_recommend_rest: selectedRestTemplate !== null && !actor.sid && visit.provider?.id === actor.id && !!user?.is_provider && !!user.license_number?.trim() && !!letterhead.clinic?.license_number?.trim(),
    rest_requirements: {
      treating_provider: !actor.sid && visit.provider?.id === actor.id && !!user?.is_provider,
      provider_license: !!user?.license_number?.trim(),
      clinic_license: !!letterhead.clinic?.license_number?.trim(),
    },
    window_open: windowOpen(visit, timeZone),
    issuer: { is_provider: !!user?.is_provider, has_license: !!user?.license_number?.trim() },
    letterhead,
    wording_confirmed: Object.fromEntries(templates.map((t) => [t.kind, t.confirmed_at !== null])),
    prefill: { body_en: prefillFromVisit(source, 'en', prefillLabels.en), body_ar: prefillFromVisit(source, 'ar', prefillLabels.ar) },
  };
};

/** `GET /patients/:id/visit-documents`: the patient's issued and cancelled documents, clinic-wide like the patient file. */
export const listForPatient = async (patientId: string, actor: Actor) => {
  const [, , patient] = await repo.findLetterhead(actor.organization_id, actor.branch_id, patientId);
  if (!patient) throw notFound('errors.patient_not_found');
  return (await repo.listByPatient(patientId, actor.organization_id, 200)).map(toDocument);
};

/**
 * VD3: Visit Documents Print without Read (the Receptionist) reaches only an **issued** document of a visit dated today (the organisation's day) in one of her branches - another
 * day's, another branch's or a cancelled one answers 404, never revealed. A Doctor's own scope reaches the visits they provide.
 */
const assertReach = (row: repo.DocumentRow, actor: Actor, scope: Scope, full: boolean, timeZone: string, now: Date = new Date()) => {
  if (!worksIn(row.branch_id)) throw notFound('visit_document.not_found');
  if (scope === 'own' && row.encounter.provider_id !== actor.id) throw notFound('visit_document.not_found');
  if (!full && (row.status !== 'issued' || isoDate(row.encounter.encounter_date) !== dateInZone(now, timeZone))) throw notFound('visit_document.not_found');
};

/** `GET /visit-documents/:id`: a sensitive read (the audit middleware records it); with the print's letterhead. `full` = the caller holds Visit Documents Read. */
export const getOne = async (id: string, actor: Actor, scope: Scope, full = true) => {
  const row = await repo.findById(id, actor.organization_id);
  if (!row) throw notFound('visit_document.not_found');
  assertReach(row, actor, scope, full, await repo.findTimezone(actor.organization_id));
  if (row.kind === REST_KIND) return { ...toDocument(row), letterhead: { clinic: null, branch: null, patient: null } };
  return { ...toDocument(row), provider_assets: row.provider_assets_snapshot, letterhead: await letterheadOf(actor.organization_id, row.branch_id, row.patient_id) };
};

// ---- issue (VD2, VD3, VD5, VD7) -----------------------------------------------------------------------------------------

export interface IssueInput extends AssetSelection {
  kind: DocumentKind;
  rest_start?: string;
  rest_end?: string;
  body_ar?: string | null;
  body_en?: string | null;
  supersedes_id?: string | null;
}

const restDay = (value: string | undefined, field: 'rest_start' | 'rest_end') => {
  const day = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : null;
  if (!day || !Number.isFinite(day.getTime()) || day.getUTCFullYear() < 1 || isoDate(day) !== value) {
    throw validationError([{ field, key: 'validation.invalid_value' }]);
  }
  return day;
};

/**
 * `POST /encounters/:id/visit-documents`: a medical report issued in one step. The visit is inside the window (VD2); the issuer is a provider with a licence and becomes the
 * signer (VD3); the doctor's text is 20-4000 characters in at least one language (VD5). The wording of the template is rendered with the visit's data and fixed with the text
 * (VD7), with whether the template was confirmed at that moment. A `supersedes_id` names the cancelled report this one corrects (VD11).
 */
export const issue = async (encounterId: string, input: IssueInput, actor: Actor, scope: Scope) => {
  refuseSupportSession(actor);
  const visit = await encounterService.getEncounterForAction(encounterId, actor, scope);
  const timeZone = await repo.findTimezone(actor.organization_id);
  if (!windowOpen(visit, timeZone)) throw conflict('visit_document.visit_closed');

  const user = await repo.findUser(actor.id, actor.organization_id);
  if (!user || !user.is_provider) throw forbidden('errors.providers_only');
  const license = user.license_number?.trim();
  if (!license) throw new AppError(403, 'visit_document.license_required', { code: 'license_required' });

  const ar = text(input.body_ar);
  const en = text(input.body_en);
  const rest = input.kind === REST_KIND;
  if (!rest && !ar && !en) throw validationError([{ field: 'body_en', key: 'validation.required' }]);
  for (const [field, value] of [['body_ar', ar], ['body_en', en]] as const) {
    if (value && (value.length < BODY_MIN || value.length > BODY_MAX)) throw validationError([{ field, key: 'validation.invalid_value' }]);
  }

  if (input.supersedes_id) {
    const earlier = await repo.findById(input.supersedes_id, actor.organization_id);
    if (!earlier || earlier.kind !== input.kind || earlier.encounter_id !== visit.id || earlier.status !== 'cancelled' || earlier.superseded_by) throw conflict('visit_document.not_correctable');
  }

  const restSettings = rest ? await repo.findRestTemplateSelection(actor.organization_id) : null;
  const restCatalog = medicalRestTemplatesFor(restSettings?.country);
  const selectedRestTemplate = rest ? (medicalRestTemplate(restSettings?.visit_document_rest_template_id, restSettings?.country) ?? restCatalog[0] ?? null) : null;
  if (rest && (!selectedRestTemplate || visit.provider?.id !== actor.id)) {
    throw forbidden('visit_document.rest_unavailable');
  }
  const letterhead = await letterheadOf(actor.organization_id, visit.branch_id, visit.patient_id);
  if (rest && !letterhead.clinic?.license_number?.trim()) throw forbidden('visit_document.rest_unavailable');
  if (rest && (ar || en)) throw validationError([{ field: 'body_en', key: 'validation.invalid_value' }]);
  const restStart = rest ? restDay(input.rest_start, 'rest_start') : null;
  const restEnd = rest ? restDay(input.rest_end, 'rest_end') : null;
  if (restStart && isoDate(restStart) < isoDate(visit.encounter_date)) throw validationError([{ field: 'rest_start', key: 'validation.invalid_value' }]);
  if (restStart && restEnd && restEnd < restStart) throw validationError([{ field: 'rest_end', key: 'validation.invalid_value' }]);
  const template = rest ? null : await templateOf(actor.organization_id, 'medical_report');
  const values = (language: 'en' | 'ar') => ({
    patient_name: patientName(letterhead, language),
    patient_id: letterhead.patient?.national_id ?? '',
    doctor_name: doctorName(visit.provider, language),
    clinic_name: clinicName(letterhead, language),
    date: isoDate(visit.encounter_date),
    statement: language === 'ar' ? statementIn(ar, en) : statementIn(en, ar),
  });
  const issuedAt = new Date();
  const assets = rest ? undefined : await selectedAssets(actor, input);
  const created = await repo.issue(
    actor.organization_id,
    yearlySequenceName(rest ? 'visit_document:RR' : SEQUENCE_BASE, issuedAt, timeZone),
    (value) => `${rest ? 'RR-' : NUMBER_PREFIX}${dateInZone(issuedAt, timeZone).slice(0, 4)}-${padSequence(value, NUMBER_WIDTH)}`,
    {
      branch_id: visit.branch_id,
      patient_id: visit.patient_id,
      encounter_id: visit.id,
      kind: input.kind,
      issued_at: issuedAt,
      issued_by: actor.id,
      issuer_name: `${user.first_name} ${user.last_name}`.trim(),
      issuer_name_ar: user.first_name_ar ? `${user.first_name_ar} ${user.last_name_ar ?? ''}`.trim() : null,
      issuer_specialty: user.specialty ?? null,
      issuer_license: license,
      provider_assets_snapshot: assets,
      wording_confirmed: rest || !!template?.confirmed_at,
      body_ar: template ? renderWording(template.body_ar, values('ar')) : null,
      body_en: template ? renderWording(template.body_en, values('en')) : null,
      patient_id_number: rest ? null : letterhead.patient?.national_id ?? null,
      ...(rest && {
        rest_start: restStart,
        rest_end: restEnd,
        rest_letterhead: {
          clinic: letterhead.clinic && { ...letterhead.clinic, has_logo: false },
          branch: letterhead.branch,
          patient_name: patientName(letterhead, 'en'),
          patient_name_ar: patientName(letterhead, 'ar'),
        },
        rest_template_snapshot: {
          id: selectedRestTemplate!.id,
          country: selectedRestTemplate!.country,
          document_type: selectedRestTemplate!.document_type,
          layout: selectedRestTemplate!.layout,
          title_en: selectedRestTemplate!.title_en,
          title_ar: selectedRestTemplate!.title_ar,
          purpose_en: selectedRestTemplate!.purpose_en,
          purpose_ar: selectedRestTemplate!.purpose_ar,
          required_fields_en: selectedRestTemplate!.required_fields_en,
          required_fields_ar: selectedRestTemplate!.required_fields_ar,
          use_notes_en: selectedRestTemplate!.use_notes_en,
          use_notes_ar: selectedRestTemplate!.use_notes_ar,
          wording_en: selectedRestTemplate!.wording_en,
          wording_ar: selectedRestTemplate!.wording_ar,
          disclaimer_en: REST_FIXED_LINE.en,
          disclaimer_ar: REST_FIXED_LINE.ar,
          sections: selectedRestTemplate!.sections,
        },
      }),
      supersedes_id: input.supersedes_id ?? null,
    },
    (tx) => assertEncounterProviderResponsible(visit.id, actor, tx),
  );
  return { ...toDocument(created), provider_assets: created.provider_assets_snapshot };
};

// ---- cancel and correct (VD11) ------------------------------------------------------------------------------------------

const loadFor = async (id: string, actor: Actor, scope: Scope) => {
  const row = await repo.findById(id, actor.organization_id);
  if (!row) throw notFound('visit_document.not_found');
  const visit = await encounterService.getEncounterForAction(row.encounter_id, actor, scope);
  return { row, visit };
};

const documentAudit = (actor: Actor, meta: RequestMeta, row: { id: string; branch_id: string }, description: string, changes: Record<string, unknown>) =>
  void auditService.record({
    organization_id: actor.organization_id,
    branch_id: row.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: ENTITY_TYPE,
    entity_id: row.id,
    description,
    changes: changes as never,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

/** `POST /visit-documents/:id/cancel` `{ reason }`: issued -> cancelled; the number is never reused and a reprint says CANCELLED. A cancelled document cannot be cancelled again (409). */
export const cancel = async (id: string, body: { reason?: string }, actor: Actor, scope: Scope, meta: RequestMeta = NO_META) => {
  refuseSupportSession(actor);
  const { row } = await loadFor(id, actor, scope);
  if (row.status !== 'issued') throw conflict('visit_document.not_issued');
  const reason = text(body.reason) ?? '';
  if (!(await repo.cancel(id, actor.organization_id, actor.id, reason, row.encounter_id,
    (tx) => assertEncounterProviderResponsible(row.encounter_id, actor, tx)))) throw conflict('visit_document.not_issued');
  documentAudit(actor, meta, row, `cancel ${row.number}`, { status: { before: 'issued', after: 'cancelled' }, cancel_reason: { before: null, after: reason } });
  return toDocument((await repo.findById(id, actor.organization_id))!);
};

/**
 * `POST /visit-documents/:id/correct` `{ reason }` - only inside the window (VD2): cancels the issued report and answers with the text it carried as the prefill of a new issue,
 * linked by `supersedes_id`, in one step (the doctor edits, then issues). The correction itself is the next `POST /encounters/:id/visit-documents`.
 */
export const correct = async (id: string, body: { reason?: string }, actor: Actor, scope: Scope, meta: RequestMeta = NO_META) => {
  refuseSupportSession(actor);
  const { row, visit } = await loadFor(id, actor, scope);
  if (row.kind === REST_KIND) {
    const [user, country, [clinic]] = await Promise.all([
      repo.findUser(actor.id, actor.organization_id), repo.findCountry(actor.organization_id),
      repo.findLetterhead(actor.organization_id, visit.branch_id, visit.patient_id),
    ]);
    if (visit.provider?.id !== actor.id || !user?.is_provider || !user.license_number?.trim() || !clinic?.license_number?.trim()) {
      throw forbidden('visit_document.rest_unavailable');
    }
  }
  if (row.status !== 'issued') throw conflict('visit_document.not_issued');
  if (!windowOpen(visit, await repo.findTimezone(actor.organization_id))) throw conflict('visit_document.visit_closed');
  const reason = text(body.reason) ?? '';
  if (!(await repo.cancel(id, actor.organization_id, actor.id, reason, row.encounter_id,
    (tx) => assertEncounterProviderResponsible(row.encounter_id, actor, tx)))) throw conflict('visit_document.not_issued');
  documentAudit(actor, meta, row, `correct ${row.number}`, { status: { before: 'issued', after: 'cancelled' }, cancel_reason: { before: null, after: reason } });
  return {
    cancelled: toDocument((await repo.findById(id, actor.organization_id))!),
    prefill: { supersedes_id: id, body_ar: row.body_ar, body_en: row.body_en },
  };
};

// ---- the review notice (VD6) --------------------------------------------------------------------------------------------

/**
 * `GET /encounters/:id/visit-documents/review-notice`: what the print needs - the follow-up date and reason of the visit (§9 rule 20; else the earliest booked appointment of the
 * patient after the visit; else none and the print is refused with 409 `visit_document.no_follow_up`), the doctor, the clinic and the template wording rendered in both languages.
 * Nothing is numbered or stored.
 */
export const reviewNotice = async (encounterId: string, actor: Actor, access: VisitAccess) => {
  const visit = await encounterService.getEncounter(encounterId, actor, access.scope, access.widen);
  const next = visit.follow_up_date ? null : await repo.findNextBooked(visit.patient_id, actor.organization_id, visit.encounter_date);
  const followUp = followUpOf(visit, next);
  if (!followUp) throw conflict('visit_document.no_follow_up');
  const [letterhead, template] = await Promise.all([letterheadOf(actor.organization_id, visit.branch_id, visit.patient_id), templateOf(actor.organization_id, 'review_notice')]);
  const values = (language: 'en' | 'ar') => ({
    patient_name: patientName(letterhead, language),
    patient_id: letterhead.patient?.national_id ?? '',
    doctor_name: doctorName(visit.provider, language),
    clinic_name: clinicName(letterhead, language),
    date: isoDate(visit.encounter_date),
    follow_up_date: followUp.time ? `${followUp.date} ${followUp.time}` : followUp.date,
  });
  return {
    encounter: { id: visit.id, encounter_number: visit.encounter_number, encounter_date: isoDate(visit.encounter_date), status: visit.status },
    follow_up: followUp,
    doctor: nameOf(visit.provider),
    letterhead,
    body_en: renderWording(template.body_en, values('en')),
    body_ar: renderWording(template.body_ar, values('ar')),
  };
};

// ---- the detailed doctor's report (VD10) --------------------------------------------------------------------------------

/**
 * `GET /encounters/:id/detailed-report`: everything the visit summary holds plus the procedures with tooth numbers, surfaces and dental kind, the diagnoses with codes and certainty,
 * the issued prescriptions, the plan link, the intake and the follow-up - and the visit's attachments the print dialog may tick: the images (JPEG, PNG, each under 5 MB) are
 * embeddable, every other file is listed by name and date only. A private document appears only when the reader can see it and an archived one never. Money is never in this report;
 * a section the caller may not read is left out (FR-085).
 */
export const detailedReport = async (encounterId: string, actor: Actor, access: VisitAccess, user: AuthUser) => {
  const visit = await encounterService.getEncounter(encounterId, actor, access.scope, access.widen);
  const held = (await permissionService.effectivePermissions(actor.id)) ?? [];
  const may = (resource: string, action: string) => held.some((p) => p.resource === resource && p.action === action);
  const [letterhead, intake, prescriptions, attachments] = await Promise.all([
    letterheadOf(actor.organization_id, visit.branch_id, visit.patient_id),
    intakeService.forEncounter(visit),
    may('prescriptions', 'read') ? prescriptionRepo.listByEncounter(visit.id, actor.organization_id) : Promise.resolve(null),
    may('documents', 'read')
      ? documentService.viewerOf(user).then((viewer) => documentService.listForPatient(visit.patient_id, { encounter_id: visit.id, take: 100 }, viewer))
      : Promise.resolve(null),
  ]);
  return {
    encounter: {
      id: visit.id,
      encounter_number: visit.encounter_number,
      encounter_date: isoDate(visit.encounter_date),
      status: visit.status,
      start_time: visit.start_time,
      end_time: visit.end_time,
      reopened_at: visit.reopened_at,
    },
    doctor: nameOf(visit.provider),
    letterhead,
    complaint: visit.chief_complaint,
    clinical_notes: visit.clinical_notes,
    examination_notes: visit.examination_notes,
    diagnoses: visit.diagnoses.map((d) => ({ id: d.id, kind: d.kind, code: d.code, name: d.name, name_ar: d.name_ar, certainty: d.certainty, tooth_numbers: d.tooth_numbers })),
    procedures: visit.procedures
      .filter((p) => p.status !== 'cancelled')
      .map((p) => ({
        id: p.id,
        name: p.name,
        status: p.status,
        tooth_number: p.tooth_number,
        surfaces: p.tooth_procedure?.surfaces ?? p.tooth_surface,
        kind: p.tooth_procedure?.kind ?? null,
        planned: !!p.planned_procedure_id,
        diagnosis: p.diagnosis ? { name: p.diagnosis.name, name_ar: p.diagnosis.name_ar } : null,
      })),
    prescriptions: prescriptions
      ? prescriptions
          .filter((p) => p.status === 'issued')
          .map((p) => prescriptionService.toPrescription(p))
          .map((p) => ({ id: p.id, number: p.number, issued_at: p.issued_at, items: p.items }))
      : null,
    intake,
    follow_up: { needed: visit.follow_up_needed, date: visit.follow_up_date ? isoDate(visit.follow_up_date) : null, notes: visit.follow_up_notes },
    treatment_plan_id: visit.treatment_plan_id,
    attachments: attachments
      ? attachments.items.map((d) => ({
          id: d.id,
          title: d.title,
          file_name: d.file_name,
          mime_type: d.mime_type,
          file_size: d.file_size,
          category: d.category,
          tooth_numbers: d.tooth_numbers,
          is_private: d.is_private,
          created_at: d.created_at,
          embeddable: (EMBEDDABLE_MIME_TYPES as readonly string[]).includes(d.mime_type) && d.file_size <= MAX_IMAGE_BYTES,
        }))
      : null,
  };
};
