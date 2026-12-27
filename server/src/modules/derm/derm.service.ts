import type { DermAnswer, DermSettingsKind, Prisma } from '@prisma/client';
import { requiredVersion } from '../../shared/version';
import { AppError, conflict, notFound } from '../../shared/errors';
import { dateInZone, isoDate, parseDate } from '../../shared/time';
import * as auditService from '../audit/audit.service';
import * as documentService from '../document/document.service';
import type { AuthUser } from '../../middleware/auth.middleware';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { assertEncounterProviderResponsible } from '../care-episode/care-episode.policy';
import * as repo from './derm.repository';
import { ABCDE_FIELDS, LESION_FIELDS, WARNING_SIZE_MM, bodySiteOf, isValidSettings } from './derm.constants';

/**
 * 038 (MVP v1.34 §27): the dermatology module's rules — lesions on the body map (DM4), observations and the warning flag
 * (DM5), photographs through the documents service with the photo consent (DM6), biopsies until the patient is told
 * (DM7), procedure settings (DM8). The generic audit middleware records the plain writes; the service records the ones
 * the middleware cannot see (photographs, observations, settings, a lesion changed by a biopsy result).
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
  /** 028: a support session's id — dermatology records are never written in one (spec edge cases). */
  sid?: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

const NO_META: RequestMeta = { ip_address: null, user_agent: null };

// ---- presenters ---------------------------------------------------------------------------------------------------------

const num = (value: Prisma.Decimal | null | undefined): number | null => (value === null || value === undefined ? null : Number(value));
const day = (value: Date | null | undefined): string | null => (value ? isoDate(value) : null);
const nameOf = (u: { id: string; first_name: string; last_name: string } | null) => (u ? { id: u.id, name: `${u.first_name} ${u.last_name}` } : null);

export const toObservation = (row: repo.ObservationRow) => ({
  id: row.id,
  lesion_id: row.lesion_id,
  encounter_id: row.encounter_id,
  observed_on: isoDate(row.observed_on),
  size_mm: num(row.size_mm),
  asymmetry: row.asymmetry,
  border_irregular: row.border_irregular,
  colour_varied: row.colour_varied,
  diameter_6mm: row.diameter_6mm,
  evolving: row.evolving,
  dermoscopy_note: row.dermoscopy_note,
  note: row.note,
  recorded_by: nameOf(row.recorder),
  created_at: row.created_at,
});

export const toLesion = (row: repo.LesionRow) => ({
  id: row.id,
  patient_id: row.patient_id,
  number: row.number,
  body_site: row.body_site,
  side: row.side,
  view: row.view,
  pos_x: Number(row.pos_x),
  pos_y: Number(row.pos_y),
  lesion_type: row.lesion_type,
  size_mm: num(row.size_mm),
  colour: row.colour,
  border: row.border,
  distribution: row.distribution,
  note: row.note,
  status: row.status,
  status_on: day(row.status_on),
  warning_abcde: row.warning_abcde,
  clinical_concern: row.clinical_concern,
  first_encounter_id: row.first_encounter_id,
  created_by: nameOf(row.creator),
  created_at: row.created_at,
  updated_at: row.updated_at,
});

export const toPhoto = (row: repo.PhotoRow) => ({
  id: row.id,
  lesion_id: row.lesion_id,
  document_id: row.document_id,
  observation_id: row.observation_id,
  title: row.document.title,
  file_name: row.document.file_name,
  mime_type: row.document.mime_type,
  encounter_id: row.document.encounter_id,
  observed_on: day(row.observation?.observed_on),
  size_mm: num(row.observation?.size_mm),
  created_at: row.created_at,
});

export const toBiopsy = (row: repo.BiopsyRow) => ({
  id: row.id,
  lesion_id: row.lesion_id,
  encounter_id: row.encounter_id,
  procedure_id: row.procedure_id,
  taken_on: isoDate(row.taken_on),
  method: row.method,
  laboratory: row.laboratory,
  specimen_label: row.specimen_label,
  status: row.status,
  cancel_reason: row.cancel_reason,
  diagnosis: row.diagnosis_item
    ? { item_id: row.diagnosis_item.id, code: row.diagnosis_item.code, name: row.diagnosis_item.name, name_ar: row.diagnosis_item.name_ar, text: row.diagnosis_text }
    : row.diagnosis_text
      ? { item_id: null, code: null, name: row.diagnosis_text, name_ar: null, text: row.diagnosis_text }
      : null,
  margins: row.margins,
  resulted_on: day(row.resulted_on),
  report_document_id: row.report_document_id,
  patient_informed_on: day(row.patient_informed_on),
  patient_informed_how: row.patient_informed_how,
  recorded_by: nameOf(row.recorder),
  resulted_by: nameOf(row.resulter),
  created_at: row.created_at,
  updated_at: row.updated_at,
});

export const toConsent = (row: repo.ConsentRow) => ({
  id: row.id,
  patient_id: row.patient_id,
  clinical_record: row.clinical_record,
  teaching: row.teaching,
  publication: row.publication,
  consented_on: isoDate(row.consented_on),
  verbal: row.verbal,
  signed_document_id: row.signed_document_id,
  withdrawn_on: day(row.withdrawn_on),
  recorded_by: nameOf(row.recorder),
  created_at: row.created_at,
  allows_photos: row.clinical_record && !row.withdrawn_on,
});

// ---- shared checks ------------------------------------------------------------------------------------------------------

const refuseSupportSession = (actor: Actor) => {
  if (actor.sid) throw new AppError(403, 'errors.support_session_read_only');
};

const fieldError = (field: string, key: string) => new AppError(400, 'errors.validation_error', [{ field, key }]);

const todayOf = async (organization_id: string): Promise<string> => dateInZone(new Date(), await repo.findTimezone(organization_id));

const assertPatient = async (patientId: string, actor: Actor) => {
  const patient = await repo.findPatient(patientId, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  return patient;
};

const assertLesion = async (id: string, actor: Actor) => {
  const lesion = await repo.findLesion(id, actor.organization_id);
  if (!lesion) throw notFound('errors.derm_lesion_not_found');
  return lesion;
};

const authorizeEncounterWrite = (encounterId: string, actor: Actor) => (tx: Prisma.TransactionClient) =>
  assertEncounterProviderResponsible(encounterId, actor, tx);

/** Visit-linked dermatology mutations must not become a patient-wide write path in strict mode. */
const requireEpisodeContext = (encounterId: string | null | undefined) => {
  if (CARE_EPISODE_POLICY_MODE === 'strict' && !encounterId) throw conflict('errors.care_episode_assignment_required');
};

/** An optional visit must be the same patient's and not cancelled. */
const checkEncounter = async (encounterId: unknown, patientId: string, actor: Actor): Promise<string | null> => {
  if (typeof encounterId !== 'string' || encounterId === '') return null;
  const encounter = await repo.findEncounter(encounterId, actor.organization_id);
  if (!encounter || encounter.patient_id !== patientId) throw fieldError('encounter_id', 'errors.derm_encounter_mismatch');
  if (encounter.status === 'cancelled') throw fieldError('encounter_id', 'errors.encounter_cancelled');
  return encounter.id;
};

const checkPastDate = (value: unknown, field: string, today: string): string => {
  if (typeof value !== 'string') throw fieldError(field, 'validation.required');
  if (value > today) throw fieldError(field, 'errors.derm_date_in_future');
  return value;
};

/** A body site's view and side must fit it (R2): a site drawn only on one view, a side only where the site has one. */
const checkSite = (data: Record<string, unknown>, current?: { body_site: string; view: string; side: string }) => {
  const slug = (data.body_site ?? current?.body_site) as string;
  const def = bodySiteOf(slug);
  if (!def) throw fieldError('body_site', 'validation.invalid_value');
  const view = (data.view ?? current?.view) as string;
  if (!def.views.includes(view as 'front' | 'back')) throw fieldError('view', 'errors.derm_view_not_applicable');
  const side = (data.side ?? current?.side ?? 'none') as string;
  if (!def.sided && (side === 'left' || side === 'right')) throw fieldError('side', 'errors.derm_side_not_applicable');
};

const audit = (actor: Actor, meta: RequestMeta, action: 'create' | 'update' | 'delete', entity_type: string, entity_id: string, changes: Record<string, { before: unknown; after: unknown }> | null) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action,
    entity_type,
    entity_id,
    description: auditService.describe(action, entity_type, entity_id),
    changes,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

const created = (row: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined).map(([k, after]) => [k, { before: null, after }]));

// ---- DM5: the warning flag ----------------------------------------------------------------------------------------------

export interface AbcdeAnswers {
  asymmetry: DermAnswer;
  border_irregular: DermAnswer;
  colour_varied: DermAnswer;
  diameter_6mm: DermAnswer;
  evolving: DermAnswer;
}

/** DM5 — any one ABCDE answer yes, or a size of 6 mm or more. */
export const hasWarningSigns = (answers: AbcdeAnswers, sizeMm: number | null): boolean =>
  ABCDE_FIELDS.some((field) => answers[field] === 'yes') || (sizeMm !== null && sizeMm >= WARNING_SIZE_MM);

// ---- skin overview ------------------------------------------------------------------------------------------------------

export const skinOf = async (patientId: string, actor: Actor) => {
  await assertPatient(patientId, actor);
  const lesions = await repo.listLesions(patientId, actor.organization_id);
  const ids = lesions.map((l) => l.id);
  const [latest, photos, openBiopsies, consent] = await Promise.all([
    repo.latestObservations(ids, actor.organization_id),
    repo.photoCounts(ids, actor.organization_id),
    repo.openBiopsyLesions(ids, actor.organization_id),
    repo.latestConsent(patientId, actor.organization_id),
  ]);
  const items = lesions.map((l) => {
    const obs = latest.get(l.id);
    return { ...toLesion(l), photo_count: photos.get(l.id) ?? 0, open_biopsy: openBiopsies.has(l.id), latest_observation: obs ? toObservation(obs) : null };
  });
  return {
    lesions: items,
    consent: consent ? toConsent(consent) : null,
    counts: {
      active: items.filter((l) => l.status === 'active').length,
      flagged: items.filter((l) => l.status === 'active' && (l.warning_abcde || l.clinical_concern)).length,
      resolved: items.filter((l) => l.status !== 'active').length,
    },
  };
};

// ---- lesions (DM4) ------------------------------------------------------------------------------------------------------

const lesionData = (body: Record<string, unknown>): Record<string, unknown> => {
  const data: Record<string, unknown> = {};
  for (const field of LESION_FIELDS) if (field in body) data[field] = body[field] === '' ? null : body[field];
  if (typeof data.note === 'string') data.note = data.note.trim() || null;
  return data;
};

export const createLesion = async (patientId: string, body: Record<string, unknown>, actor: Actor) => {
  refuseSupportSession(actor);
  await assertPatient(patientId, actor);
  const data = lesionData(body);
  checkSite(data);
  const first_encounter_id = await checkEncounter(body.encounter_id, patientId, actor);
  requireEpisodeContext(first_encounter_id);
  const row = await repo.createLesion(actor.organization_id, {
    ...(data as Omit<Prisma.DermLesionUncheckedCreateInput, 'number' | 'organization_id' | 'patient_id' | 'created_by'>),
    patient_id: patientId,
    first_encounter_id,
    created_by: actor.id,
  }, first_encounter_id ? authorizeEncounterWrite(first_encounter_id, actor) : undefined);
  return toLesion(row);
};

export const getLesion = async (id: string, actor: Actor) => {
  const lesion = await assertLesion(id, actor);
  const [observations, photos, biopsies, settings] = await Promise.all([
    repo.listObservations(id, actor.organization_id),
    repo.listPhotos(id, actor.organization_id),
    repo.listBiopsies(id, actor.organization_id),
    repo.settingsForLesion(id, actor.organization_id),
  ]);
  return {
    ...toLesion(lesion),
    observations: observations.map(toObservation),
    photos: photos.map(toPhoto),
    biopsies: biopsies.map(toBiopsy),
    procedures: settings.map((s) => ({
      procedure_id: s.procedure.id,
      name: s.procedure.name,
      performed_at: s.procedure.performed_at,
      status: s.procedure.status,
      encounter_id: s.procedure.encounter_id,
      kind: s.kind,
      settings: s.settings,
    })),
  };
};

export const updateLesion = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  refuseSupportSession(actor);
  const lesion = await assertLesion(id, actor);
  requireEpisodeContext(lesion.first_encounter_id);
  const data = lesionData(body);
  if ('body_site' in data || 'view' in data || 'side' in data) checkSite(data, lesion);
  if (typeof body.status === 'string') {
    data.status = body.status;
    if (body.status === 'active') data.status_on = null;
    else {
      const today = await todayOf(actor.organization_id);
      data.status_on = parseDate(body.status_on === undefined || body.status_on === null ? today : checkPastDate(body.status_on, 'status_on', today));
    }
  }
  if (typeof body.clinical_concern === 'boolean') data.clinical_concern = body.clinical_concern;
  // Spec edge case: two people editing — the last save wins and the later saver is told they overwrote a newer version.
  // The version is required here even though the save is not refused for it: a lesion write says which version it was read at, and the answer tells
  // the saver they overwrote a newer one. Required and report-only, which is the policy this surface was specified with.
  const expected = requiredVersion(body);
  const overwritten = lesion.updated_at.getTime() > expected.getTime();
  const row = await repo.updateLesion(
    id,
    data as Prisma.DermLesionUncheckedUpdateInput,
    lesion.first_encounter_id,
    lesion.first_encounter_id ? authorizeEncounterWrite(lesion.first_encounter_id, actor) : undefined,
  );
  return { ...toLesion(row), overwritten };
};

export const deleteLesion = async (id: string, actor: Actor) => {
  refuseSupportSession(actor);
  const lesion = await assertLesion(id, actor);
  requireEpisodeContext(lesion.first_encounter_id);
  const tz = await repo.findTimezone(actor.organization_id);
  const createdToday = dateInZone(lesion.created_at, tz) === dateInZone(new Date(), tz);
  if (!createdToday) throw conflict('errors.derm_lesion_not_deletable');
  const deleted = await repo.softDeleteLesionIfEmpty(
    id,
    actor.organization_id,
    lesion.first_encounter_id,
    lesion.first_encounter_id ? authorizeEncounterWrite(lesion.first_encounter_id, actor) : undefined,
  );
  if (!deleted) throw conflict('errors.derm_lesion_not_deletable');
};

// ---- observations (DM5) -------------------------------------------------------------------------------------------------

export const addObservation = async (lesionId: string, body: Record<string, unknown>, actor: Actor, meta: RequestMeta = NO_META) => {
  refuseSupportSession(actor);
  const lesion = await assertLesion(lesionId, actor);
  const today = await todayOf(actor.organization_id);
  const observed_on = checkPastDate(body.observed_on, 'observed_on', today);
  const encounter_id = await checkEncounter(body.encounter_id, lesion.patient_id, actor);
  requireEpisodeContext(encounter_id);
  const answers = Object.fromEntries(ABCDE_FIELDS.map((f) => [f, typeof body[f] === 'string' ? body[f] : 'not_assessed'])) as unknown as AbcdeAnswers;
  const size = typeof body.size_mm === 'number' ? body.size_mm : null;
  const text = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

  // The flag and size follow the newest observation only (an older one entered late changes nothing on the lesion).
  const newest = (await repo.latestObservations([lesionId], actor.organization_id)).get(lesionId);
  const isNewest = !newest || observed_on >= isoDate(newest.observed_on);
  const lesionUpdate: Prisma.DermLesionUncheckedUpdateInput = isNewest
    ? { warning_abcde: hasWarningSigns(answers, size ?? num(lesion.size_mm)), ...(size !== null ? { size_mm: size } : {}) }
    : {};

  const data: Prisma.DermLesionObservationUncheckedCreateInput = {
    organization_id: actor.organization_id,
    lesion_id: lesionId,
    encounter_id,
    observed_on: parseDate(observed_on),
    size_mm: size,
    ...answers,
    dermoscopy_note: text(body.dermoscopy_note),
    note: text(body.note),
    recorded_by: actor.id,
  };
  const { observation, lesion: updated } = await repo.createObservation(
    data, lesionUpdate, encounter_id ? authorizeEncounterWrite(encounter_id, actor) : undefined,
  );
  await audit(actor, meta, 'create', 'derm_lesion_observation', observation.id, created({ lesion_id: lesionId, observed_on, size_mm: size, ...answers }));
  if (updated.warning_abcde !== lesion.warning_abcde || num(updated.size_mm) !== num(lesion.size_mm)) {
    await audit(actor, meta, 'update', 'derm_lesion', lesionId, {
      ...(updated.warning_abcde !== lesion.warning_abcde ? { warning_abcde: { before: lesion.warning_abcde, after: updated.warning_abcde } } : {}),
      ...(num(updated.size_mm) !== num(lesion.size_mm) ? { size_mm: { before: num(lesion.size_mm), after: num(updated.size_mm) } } : {}),
    });
  }
  return { observation: toObservation(observation), lesion: toLesion(updated) };
};

// ---- photographs and consent (DM6) --------------------------------------------------------------------------------------

/** Check before storage and again under the episode lock before linking the upload. */
const needsVerbalConsent = async (patientId: string, verbal: boolean, actor: Actor, tx?: Prisma.TransactionClient) => {
  const current = await repo.latestConsent(patientId, actor.organization_id, tx);
  if (current?.withdrawn_on) throw conflict('errors.photo_consent_withdrawn');
  // Audit C4-15 (D11): a recorded refusal blocks photographs until a NEW consent (written or verbal, with who and when) is recorded - the verbal tick of
  // this upload cannot override it. Only a patient with no consent on file can be photographed on the verbal tick.
  if (current && !current.clinical_record) throw conflict('errors.photo_consent_refused');
  if (current?.clinical_record) return false;
  if (!verbal) throw conflict('errors.photo_consent_required');
  return true;
};

export const addPhoto = async (
  lesionId: string,
  body: Record<string, unknown>,
  file: { buffer: Buffer; originalname: string } | undefined,
  user: AuthUser,
  meta: RequestMeta = NO_META,
) => {
  const actor: Actor = { id: user.id, organization_id: user.organization_id, branch_id: user.branch_id, sid: user.sid };
  refuseSupportSession(actor);
  const lesion = await assertLesion(lesionId, actor);
  if (!file) throw fieldError('file', 'image.file_required');
  let observationId: string | null = null;
  if (typeof body.observation_id === 'string' && body.observation_id !== '') {
    const observation = await repo.findObservation(body.observation_id, actor.organization_id);
    if (!observation || observation.lesion_id !== lesionId) throw fieldError('observation_id', 'errors.derm_observation_mismatch');
    observationId = observation.id;
  }
  const encounter_id = await checkEncounter(body.encounter_id, lesion.patient_id, actor);
  requireEpisodeContext(encounter_id);
  if (encounter_id) await assertEncounterProviderResponsible(encounter_id, actor);
  const verbal = body.verbal_consent === true || body.verbal_consent === 'true';
  await needsVerbalConsent(lesion.patient_id, verbal, actor);
  const today = await todayOf(actor.organization_id);

  const viewer = await documentService.viewerOf(user);
  const title = typeof body.title === 'string' && body.title.trim() !== '' ? body.title.trim() : `#${lesion.number}`;
  const document = await documentService.upload({ patient_id: lesion.patient_id, category: 'photo', title, encounter_id }, file, viewer);
  let photo: repo.PhotoRow;
  let consentId: string | null;
  try {
    ({ photo, consentId } = await repo.createPhoto(
      { organization_id: actor.organization_id, lesion_id: lesionId, document_id: document.id, observation_id: observationId },
      encounter_id ? authorizeEncounterWrite(encounter_id, actor) : undefined,
      async (tx) => {
        if (!(await needsVerbalConsent(lesion.patient_id, verbal, actor, tx))) return null;
        const consent = await repo.createConsent({
          organization_id: actor.organization_id, patient_id: lesion.patient_id, clinical_record: true,
          teaching: false, publication: false, consented_on: parseDate(today), verbal: true, recorded_by: actor.id,
        }, tx);
        return consent.id;
      },
    ));
  } catch (err) {
    // Never leave a photograph that no lesion shows: the document is archived (still restorable) and the error stands.
    await repo.archiveDocument(document.id, actor.id);
    throw err;
  }
  if (consentId) await audit(actor, meta, 'create', 'derm_photo_consent', consentId, created({
    patient_id: lesion.patient_id, clinical_record: true, teaching: false, publication: false, consented_on: today, verbal: true,
  }));
  await audit(actor, meta, 'create', 'document', document.id, created({ patient_id: lesion.patient_id, category: 'photo', title, encounter_id }));
  await audit(actor, meta, 'create', 'derm_lesion_photo', photo.id, created({ lesion_id: lesionId, document_id: document.id, observation_id: observationId }));
  return { photo: toPhoto(photo), document };
};

export const removePhoto = async (lesionId: string, photoId: string, actor: Actor, meta: RequestMeta = NO_META) => {
  refuseSupportSession(actor);
  await assertLesion(lesionId, actor);
  const photo = await repo.findPhoto(photoId, lesionId, actor.organization_id);
  if (!photo) throw notFound('errors.derm_photo_not_found');
  const encounter_id = photo.document.encounter_id;
  requireEpisodeContext(encounter_id);
  await repo.deletePhoto(
    photo.id,
    photo.document_id,
    actor.id,
    encounter_id,
    encounter_id ? authorizeEncounterWrite(encounter_id, actor) : undefined,
  );
  await audit(actor, meta, 'delete', 'derm_lesion_photo', photo.id, { lesion_id: { before: lesionId, after: null }, document_id: { before: photo.document_id, after: null } });
  await audit(actor, meta, 'update', 'document', photo.document_id, { archived: { before: false, after: true } });
};

export const listConsents = async (patientId: string, actor: Actor) => {
  await assertPatient(patientId, actor);
  return (await repo.listConsents(patientId, actor.organization_id)).map(toConsent);
};

export const createConsent = async (patientId: string, body: Record<string, unknown>, actor: Actor) => {
  refuseSupportSession(actor);
  await assertPatient(patientId, actor);
  const today = await todayOf(actor.organization_id);
  const consented_on = checkPastDate(body.consented_on, 'consented_on', today);
  let signed_document_id: string | null = null;
  if (typeof body.signed_document_id === 'string' && body.signed_document_id !== '') {
    const doc = await repo.findDocument(body.signed_document_id, actor.organization_id);
    if (!doc || doc.patient_id !== patientId) throw fieldError('signed_document_id', 'errors.derm_document_mismatch');
    signed_document_id = doc.id;
  }
  const row = await repo.createConsent({
    organization_id: actor.organization_id,
    patient_id: patientId,
    clinical_record: body.clinical_record === true,
    teaching: body.teaching === true,
    publication: body.publication === true,
    consented_on: parseDate(consented_on),
    verbal: false,
    signed_document_id,
    recorded_by: actor.id,
  });
  return toConsent(row);
};

export const withdrawConsent = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  refuseSupportSession(actor);
  const consent = await repo.findConsent(id, actor.organization_id);
  if (!consent) throw notFound('errors.derm_consent_not_found');
  if (consent.withdrawn_on) throw conflict('errors.consent_already_withdrawn');
  const today = await todayOf(actor.organization_id);
  const withdrawn_on = checkPastDate(body.withdrawn_on ?? today, 'withdrawn_on', today);
  if (withdrawn_on < isoDate(consent.consented_on)) throw fieldError('withdrawn_on', 'errors.derm_date_before_consent');
  return toConsent(await repo.updateConsent(id, { withdrawn_on: parseDate(withdrawn_on) }));
};

// ---- biopsies (DM7) -----------------------------------------------------------------------------------------------------

export const addBiopsy = async (lesionId: string, body: Record<string, unknown>, actor: Actor) => {
  refuseSupportSession(actor);
  const lesion = await assertLesion(lesionId, actor);
  const today = await todayOf(actor.organization_id);
  const taken_on = checkPastDate(body.taken_on, 'taken_on', today);
  let encounter_id = await checkEncounter(body.encounter_id, lesion.patient_id, actor);
  let procedure_id: string | null = null;
  if (typeof body.procedure_id === 'string' && body.procedure_id !== '') {
    const procedure = await repo.findProcedure(body.procedure_id, actor.organization_id);
    if (!procedure || procedure.patient_id !== lesion.patient_id) throw fieldError('procedure_id', 'errors.derm_procedure_mismatch');
    if (procedure.status === 'cancelled') throw fieldError('procedure_id', 'errors.procedure_cancelled');
    procedure_id = procedure.id;
    const procedureEncounterId = procedure.encounter_id
      ? await checkEncounter(procedure.encounter_id, lesion.patient_id, actor)
      : null;
    if (encounter_id && procedureEncounterId && encounter_id !== procedureEncounterId) throw fieldError('encounter_id', 'errors.derm_encounter_mismatch');
    encounter_id = procedureEncounterId ?? encounter_id;
  }
  requireEpisodeContext(encounter_id);
  const text = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
  const row = await repo.createBiopsy({
    organization_id: actor.organization_id,
    lesion_id: lesionId,
    encounter_id,
    procedure_id,
    taken_on: parseDate(taken_on),
    method: body.method as Prisma.DermBiopsyUncheckedCreateInput['method'],
    laboratory: text(body.laboratory),
    specimen_label: text(body.specimen_label),
    recorded_by: actor.id,
  }, encounter_id ? authorizeEncounterWrite(encounter_id, actor) : undefined);
  return toBiopsy(row);
};

const assertBiopsy = async (id: string, actor: Actor) => {
  const biopsy = await repo.findBiopsy(id, actor.organization_id);
  if (!biopsy || biopsy.lesion.deleted_at) throw notFound('errors.derm_biopsy_not_found');
  return biopsy;
};

const reread = async (id: string) => toBiopsy((await repo.findBiopsyById(id))!);

export const recordResult = async (id: string, body: Record<string, unknown>, actor: Actor, meta: RequestMeta = NO_META) => {
  refuseSupportSession(actor);
  const biopsy = await assertBiopsy(id, actor);
  requireEpisodeContext(biopsy.encounter_id);
  if (biopsy.status !== 'awaiting_result') throw conflict('errors.biopsy_not_awaiting');
  const today = await todayOf(actor.organization_id);
  const resulted_on = checkPastDate(body.resulted_on, 'resulted_on', today);
  if (resulted_on < isoDate(biopsy.taken_on)) throw fieldError('resulted_on', 'errors.derm_result_before_biopsy');
  let diagnosis_item_id: string | null = null;
  if (typeof body.diagnosis_item_id === 'string' && body.diagnosis_item_id !== '') {
    if (!(await repo.findCatalogItem(body.diagnosis_item_id, actor.organization_id))) throw fieldError('diagnosis_item_id', 'errors.not_found');
    diagnosis_item_id = body.diagnosis_item_id;
  }
  const diagnosis_text = typeof body.diagnosis_text === 'string' && body.diagnosis_text.trim() !== '' ? body.diagnosis_text.trim() : null;
  if (!diagnosis_item_id && !diagnosis_text) throw fieldError('diagnosis_text', 'errors.derm_diagnosis_required');
  let report_document_id: string | null = null;
  if (typeof body.report_document_id === 'string' && body.report_document_id !== '') {
    const doc = await repo.findDocument(body.report_document_id, actor.organization_id);
    if (!doc || doc.patient_id !== biopsy.lesion.patient_id) throw fieldError('report_document_id', 'errors.derm_document_mismatch');
    report_document_id = doc.id;
  }
  const recorded = await repo.recordBiopsyResult(id, actor.organization_id, biopsy.encounter_id, {
    status: 'resulted',
    resulted_on: parseDate(resulted_on),
    diagnosis_item_id,
    diagnosis_text,
    margins: body.margins as Prisma.DermBiopsyUncheckedUpdateManyInput['margins'],
    report_document_id,
    resulted_by: actor.id,
  }, biopsy.encounter_id ? authorizeEncounterWrite(biopsy.encounter_id, actor) : undefined);
  if (!recorded) throw conflict('errors.biopsy_not_awaiting');

  const before = recorded.beforeLesion;
  const after = recorded.afterLesion;
  if (before && after) {
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    if (before.warning_abcde !== after.warning_abcde) changes.warning_abcde = { before: before.warning_abcde, after: after.warning_abcde };
    if (before.status !== after.status) changes.status = { before: before.status, after: after.status };
    if (day(before.status_on) !== day(after.status_on)) changes.status_on = { before: day(before.status_on), after: day(after.status_on) };
    if (Object.keys(changes).length > 0) await audit(actor, meta, 'update', 'derm_lesion', before.id, changes);
  }
  return toBiopsy(recorded.biopsy);
};

export const recordNotified = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  refuseSupportSession(actor);
  const biopsy = await assertBiopsy(id, actor);
  requireEpisodeContext(biopsy.encounter_id);
  if (biopsy.status !== 'resulted') throw conflict('errors.biopsy_not_resulted');
  if (biopsy.patient_informed_on) throw conflict('errors.biopsy_already_notified');
  const today = await todayOf(actor.organization_id);
  const informed = checkPastDate(body.patient_informed_on, 'patient_informed_on', today);
  if (biopsy.resulted_on && informed < isoDate(biopsy.resulted_on)) throw fieldError('patient_informed_on', 'errors.derm_informed_before_result');
  const changed = await repo.updateBiopsyIf(id, { status: 'resulted', patient_informed_on: null }, {
    patient_informed_on: parseDate(informed),
    patient_informed_how: body.patient_informed_how as Prisma.DermBiopsyUncheckedUpdateManyInput['patient_informed_how'],
  }, biopsy.encounter_id, biopsy.encounter_id ? authorizeEncounterWrite(biopsy.encounter_id, actor) : undefined);
  if (!changed) throw conflict('errors.biopsy_already_notified');
  return reread(id);
};

export const cancelBiopsy = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  refuseSupportSession(actor);
  const biopsy = await assertBiopsy(id, actor);
  requireEpisodeContext(biopsy.encounter_id);
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const changed = await repo.updateBiopsyIf(
    id, { status: 'awaiting_result' }, { status: 'cancelled', cancel_reason: reason }, biopsy.encounter_id,
    biopsy.encounter_id ? authorizeEncounterWrite(biopsy.encounter_id, actor) : undefined,
  );
  if (!changed) throw conflict('errors.biopsy_not_awaiting');
  return reread(id);
};

// ---- procedure settings (DM8) -------------------------------------------------------------------------------------------

const assertProcedure = async (procedureId: string, actor: Actor) => {
  const procedure = await repo.findProcedure(procedureId, actor.organization_id);
  if (!procedure) throw notFound('errors.procedure_not_found');
  return procedure;
};

export const getSettings = async (procedureId: string, actor: Actor) => {
  await assertProcedure(procedureId, actor);
  const row = await repo.findSettings(procedureId, actor.organization_id);
  return row ? { procedure_id: row.procedure_id, kind: row.kind, settings: row.settings, lesion_ids: row.lesion_ids, updated_at: row.updated_at } : null;
};

export const putSettings = async (procedureId: string, body: Record<string, unknown>, actor: Actor, meta: RequestMeta = NO_META) => {
  refuseSupportSession(actor);
  const procedure = await assertProcedure(procedureId, actor);
  requireEpisodeContext(procedure.encounter_id);
  if (procedure.status === 'cancelled') throw conflict('errors.procedure_cancelled');
  const kind = body.kind as DermSettingsKind;
  const settings = (body.settings ?? {}) as Record<string, unknown>;
  if (!isValidSettings(kind, settings)) throw fieldError('settings', 'errors.derm_settings_invalid');
  const clean = Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));
  const lesion_ids = [...new Set(Array.isArray(body.lesion_ids) ? (body.lesion_ids as string[]) : [])];
  if (lesion_ids.length > 0 && (await repo.countLesionsOfPatient(lesion_ids, procedure.patient_id, actor.organization_id)) !== lesion_ids.length) {
    throw fieldError('lesion_ids', 'errors.derm_lesion_mismatch');
  }
  const before = await repo.findSettings(procedureId, actor.organization_id);
  const row = await repo.upsertSettings(
    actor.organization_id,
    procedureId,
    { kind, settings: clean as Prisma.InputJsonValue, lesion_ids },
    procedure.encounter_id,
    procedure.encounter_id ? authorizeEncounterWrite(procedure.encounter_id, actor) : undefined,
  );
  await audit(actor, meta, before ? 'update' : 'create', 'derm_procedure_settings', row.id, {
    procedure_id: { before: before ? procedureId : null, after: procedureId },
    kind: { before: before?.kind ?? null, after: kind },
    settings: { before: before?.settings ?? null, after: clean },
    lesion_ids: { before: before?.lesion_ids ?? null, after: lesion_ids },
  });
  return { procedure_id: row.procedure_id, kind: row.kind, settings: row.settings, lesion_ids: row.lesion_ids, updated_at: row.updated_at };
};
