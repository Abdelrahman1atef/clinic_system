import type { Prisma } from '@prisma/client';
import { AppError, conflict, notFound, validationError } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { isoDate, nowInZone, parseDate } from '../../shared/time';
import {
  SITE_CODES, attachmentLevel, furcationEntrances, summarize,
  type FurcationEntrance, type PerioToothInput, type SiteCode,
} from '../../shared/perio';
import * as dentalService from '../dental/dental.service';
import * as auditService from '../audit/audit.service';
import * as repo from './perio.repository';
import { EXAM_FIELDS, FIRST_TOOTH, LAST_TOOTH, assertPerioTransition } from './perio.constants';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

// ---- DTOs -----------------------------------------------------------------------------------------------

const nameOf = (u: { id: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null }) => ({
  id: u.id,
  name: `${u.first_name} ${u.last_name}`,
  name_ar: u.first_name_ar && u.last_name_ar ? `${u.first_name_ar} ${u.last_name_ar}` : null,
});

const toothDto = (r: repo.ReadingRow) => ({
  tooth_number: r.tooth_number,
  skipped: r.skipped,
  implant: r.implant,
  mobility: r.mobility,
  furcation: { b: r.furcation_b, l: r.furcation_l, m: r.furcation_m, d: r.furcation_d },
  notes: r.notes,
  updated_at: r.updated_at,
  sites: Object.fromEntries(
    r.sites.map((s) => [
      s.site,
      {
        probing_depth: s.probing_depth,
        gingival_margin: s.gingival_margin,
        bleeding: s.bleeding,
        suppuration: s.suppuration,
        attachment_level: attachmentLevel(s.probing_depth, s.gingival_margin),
      },
    ])
  ),
});

const inputsOf = (teeth: repo.ReadingRow[]): PerioToothInput[] =>
  teeth.map((r) => ({
    tooth_number: r.tooth_number,
    skipped: r.skipped,
    mobility: r.mobility,
    furcation: { b: r.furcation_b, l: r.furcation_l, m: r.furcation_m, d: r.furcation_d },
    sites: Object.fromEntries(r.sites.map((s) => [s.site, s])),
  }));

/**
 * The P6 figures: fixed at completion, and computed live (with `live: true`) while the exam is a draft.
 * The `live` marker also makes a reopen's audit diff carry the old fixed summary.
 */
const summaryOf = (exam: repo.ExamRow) =>
  exam.status === 'completed' && exam.summary ? exam.summary : { ...summarize(inputsOf(exam.teeth)), live: true };

const rowDto = (exam: repo.ExamRow) => ({
  id: exam.id,
  exam_date: isoDate(exam.exam_date),
  status: exam.status,
  examiner: nameOf(exam.examiner),
  encounter_id: exam.encounter_id,
  summary: summaryOf(exam),
  completed_at: exam.completed_at,
});

/** Spec §10 exam detail: header, 32 teeth with their sites and computed attachment levels, and the summary. */
export const toDetail = (exam: repo.ExamRow) => ({
  ...rowDto(exam),
  branch_id: exam.branch_id,
  patient_id: exam.patient_id,
  examiner_id: exam.examiner_id,
  notes: exam.notes,
  was_completed: exam.was_completed,
  completed_by: exam.completed_by,
  created_at: exam.created_at,
  updated_at: exam.updated_at,
  teeth: exam.teeth.map(toothDto),
});

// ---- checks ---------------------------------------------------------------------------------------------

const loadExam = async (id: string, actor: Actor, tx?: repo.Tx) => {
  const exam = await repo.findById(id, actor.organization_id, tx);
  if (!exam) throw notFound('errors.perio_exam_not_found');
  return exam;
};

const assertDraft = (exam: { status: string }) => {
  if (exam.status !== 'draft') throw conflict('errors.perio_exam_not_editable');
};

/** Research R2 — an active provider of the organisation. */
const assertExaminer = async (examinerId: string, actor: Actor) => {
  const user = await repo.findUser(examinerId, actor.organization_id);
  if (!user || !user.is_provider || user.status !== 'active') {
    throw validationError([{ field: 'examiner_id', key: 'errors.perio_examiner_invalid' }]);
  }
};

/** Research R2 — the visit must be the same patient's and not cancelled (the documents' shape). */
const assertEncounter = async (encounterId: string, patientId: string, actor: Actor) => {
  const encounter = await repo.findEncounter(encounterId, actor.organization_id);
  if (!encounter || encounter.patient_id !== patientId) {
    throw validationError([{ field: 'encounter_id', key: 'errors.encounter_patient_mismatch' }]);
  }
  if (encounter.status === 'cancelled') {
    throw validationError([{ field: 'encounter_id', key: 'errors.encounter_not_linkable' }]);
  }
};

// ---- endpoints ------------------------------------------------------------------------------------------

export const listExams = async (patientId: string, actor: Actor) => {
  const patient = await repo.findPatient(patientId, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  return (await repo.listForPatient(patientId, actor.organization_id)).map(rowDto);
};

export const getExam = async (id: string, actor: Actor) => toDetail(await loadExam(id, actor));

export const startExam = async (patientId: string, body: Record<string, unknown>, actor: Actor) => {
  const data = pick(body, EXAM_FIELDS) as { exam_date?: string; examiner_id?: string | null; encounter_id?: string | null; notes?: string | null };

  const patient = await repo.findPatient(patientId, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  if (patient.status !== 'active') throw new AppError(409, 'errors.patient_inactive');

  // The examiner defaults to the actor when the actor is a provider.
  let examinerId = data.examiner_id ?? null;
  if (!examinerId) {
    const self = await repo.findUser(actor.id, actor.organization_id);
    if (self?.is_provider) examinerId = actor.id;
  }
  if (!examinerId) throw validationError([{ field: 'examiner_id', key: 'errors.perio_examiner_invalid' }]);
  await assertExaminer(examinerId, actor);

  if (data.encounter_id) await assertEncounter(data.encounter_id, patientId, actor);

  // P1: teeth that are `missing` on the chart start skipped, implants are flagged; no chart means neither.
  const statuses = await dentalService.toothStatusesByNumber(patientId);
  const readings = Array.from({ length: LAST_TOOTH }, (_, i) => {
    const status = statuses.get(i + FIRST_TOOTH);
    return { tooth_number: i + FIRST_TOOTH, skipped: status === 'missing', implant: status === 'implant' };
  });

  const timezone = (await repo.findOrganizationTimezone(actor.organization_id))?.timezone ?? 'UTC';
  const exam = await repo.createWithReadings({
    branch_id: actor.branch_id,
    patient_id: patientId,
    encounter_id: data.encounter_id ?? null,
    examiner_id: examinerId,
    exam_date: parseDate(data.exam_date ?? nowInZone(timezone).date),
    notes: data.notes ?? null,
    readings,
  });
  return toDetail(exam);
};

export const updateHeader = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const data = pick(body, EXAM_FIELDS) as { exam_date?: string; examiner_id?: string | null; encounter_id?: string | null; notes?: string | null };
  const row = await repo.withExamLock(id, async (tx) => {
    const exam = await loadExam(id, actor, tx);
    assertDraft(exam);

    const update: Prisma.PerioExamUncheckedUpdateInput = {};
    if (data.exam_date) update.exam_date = parseDate(data.exam_date);
    if (data.examiner_id) {
      await assertExaminer(data.examiner_id, actor);
      update.examiner_id = data.examiner_id;
    }
    if (data.encounter_id !== undefined) {
      if (data.encounter_id) await assertEncounter(data.encounter_id, exam.patient_id, actor);
      update.encounter_id = data.encounter_id;
    }
    if (data.notes !== undefined) update.notes = data.notes;
    return repo.updateHeader(tx, id, update);
  });
  return toDetail(row);
};

// ---- tooth save (P4, research R4) -----------------------------------------------------------------------

export interface SiteBody {
  probing_depth?: number | null;
  gingival_margin?: number | null;
  bleeding?: boolean | null;
  suppuration?: boolean | null;
}

export interface ToothBody {
  skipped?: boolean;
  mobility?: number | null;
  furcation?: Partial<Record<FurcationEntrance, number | null>> | null;
  notes?: string | null;
  sites?: Partial<Record<SiteCode, SiteBody | null>> | null;
  expected_updated_at?: string | null;
}

type Changes = Record<string, { before: unknown; after: unknown }>;

const ENTRANCES: readonly FurcationEntrance[] = ['b', 'l', 'm', 'd'];

export const saveTooth = async (examId: string, toothNumber: number, body: ToothBody, actor: Actor) => {
  const { reading, changes, overwritten } = await repo.withExamLock(examId, async (tx) => {
    const exam = await loadExam(examId, actor, tx);
    if (!Number.isInteger(toothNumber) || toothNumber < FIRST_TOOTH || toothNumber > LAST_TOOTH) {
      throw notFound('errors.perio_tooth_not_found');
    }
    assertDraft(exam);
    const current = exam.teeth.find((t) => t.tooth_number === toothNumber);
    if (!current) throw notFound('errors.perio_tooth_not_found');

    // P3: only real entrances, and never on an implant.
    const entrances = furcationEntrances(toothNumber);
    for (const entrance of ENTRANCES) {
      const grade = body.furcation?.[entrance];
      if (grade != null && (current.implant || !entrances.includes(entrance))) {
        throw new AppError(400, 'errors.perio_furcation_entrance', undefined, { tooth: toothNumber, entrance });
      }
    }

    const changes: Changes = {};
    const track = (key: string, before: unknown, after: unknown) => {
      if (before !== after) changes[key] = { before, after };
    };

    const update: repo.ReadingUpdate = {};
    if (body.skipped !== undefined) {
      update.skipped = body.skipped;
      track('skipped', current.skipped, body.skipped);
    }
    if (body.mobility !== undefined) {
      update.mobility = body.mobility;
      track('mobility', current.mobility, body.mobility);
    }
    if (body.notes !== undefined) {
      update.notes = body.notes;
      track('notes', current.notes, body.notes);
    }
    for (const entrance of ENTRANCES) {
      const grade = body.furcation?.[entrance];
      if (grade === undefined) continue;
      const column = `furcation_${entrance}` as const;
      update[column] = grade;
      track(`furcation.${entrance}`, current[column], grade);
    }

    const sites: repo.SiteUpsert[] = [];
    for (const code of SITE_CODES) {
      const given = body.sites?.[code];
      if (!given) continue;
      const existing = current.sites.find((s) => s.site === code);
      const next: repo.SiteUpsert = {
        site: code,
        probing_depth: 'probing_depth' in given ? (given.probing_depth ?? null) : (existing?.probing_depth ?? null),
        gingival_margin: 'gingival_margin' in given ? (given.gingival_margin ?? null) : (existing?.gingival_margin ?? null),
        bleeding: 'bleeding' in given ? Boolean(given.bleeding) : (existing?.bleeding ?? false),
        suppuration: 'suppuration' in given ? Boolean(given.suppuration) : (existing?.suppuration ?? false),
      };
      for (const field of ['probing_depth', 'gingival_margin', 'bleeding', 'suppuration'] as const) {
        if (field in given) {
          track(`sites.${code}.${field}`, existing ? existing[field] : field === 'bleeding' || field === 'suppuration' ? false : null, next[field]);
        }
      }
      sites.push(next);
    }

    const overwritten =
      !!body.expected_updated_at && new Date(body.expected_updated_at).getTime() !== current.updated_at.getTime();
    const reading = await repo.saveReading(tx, current.id, update, sites);
    return { reading, changes, overwritten };
  });

  // One audited write per tooth save; the path is too deep for the middleware, so it is recorded here after commit.
  if (Object.keys(changes).length > 0) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'perio_tooth_reading',
      entity_id: reading.id,
      description: `perio:${examId}`,
      changes,
    });
  }

  return { tooth: toothDto(reading), overwritten };
};

// ---- lifecycle (P7, P8) ---------------------------------------------------------------------------------

export const completeExam = async (id: string, actor: Actor) => {
  const row = await repo.withExamLock(id, async (tx) => {
    const exam = await loadExam(id, actor, tx);
    assertPerioTransition(exam.status, 'completed');
    const summary = summarize(inputsOf(exam.teeth));
    return repo.complete(tx, id, { summary: summary as unknown as Prisma.InputJsonValue, completed_by: actor.id });
  });
  return toDetail(row);
};

export const reopenExam = async (id: string, actor: Actor) => {
  const row = await repo.withExamLock(id, async (tx) => {
    const exam = await loadExam(id, actor, tx);
    assertPerioTransition(exam.status, 'draft');
    return repo.reopen(tx, id);
  });
  return toDetail(row);
};

export const deleteExam = async (id: string, actor: Actor) =>
  repo.withExamLock(id, async (tx) => {
    const exam = await loadExam(id, actor, tx);
    if (exam.status !== 'draft' || exam.was_completed) throw conflict('errors.perio_exam_not_deletable');
    return repo.softDelete(tx, id);
  });
