import type { $Enums, Prisma } from '@prisma/client';
import { AppError, conflict, notFound, validationError } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { toothInBothNotations } from '../../shared/teeth';
import { isoDate, nowInZone, parseDate } from '../../shared/time';
import {
  SITE_CODES, attachmentLevel, cairoType, furcationEntrances, indexSets, recessionOf, summarize,
  type FurcationEntrance, type PerioToothInput, type SiteCode,
} from '../../shared/perio';
import { assess, type AssessOptions, type AssessResult, type RiskFactors } from '../../shared/perio-assessment';
import * as dentalService from '../dental/dental.service';
import * as auditService from '../audit/audit.service';
import * as repo from './perio.repository';
import { assertEncounterProviderResponsible } from '../care-episode/care-episode.policy';
import { lockCareEpisodesForEncounters } from '../care-episode/care-episode.lock';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import {
  EXAM_FIELDS, FIRST_TOOTH, LAST_TOOTH, RECALL_INTERVALS, assertPerioTransition,
  type CopyLayer, type GingivalPhenotype, type ImplantPerioStatus, type PerioExamType,
} from './perio.constants';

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

/** The recession set + sites of a reading, shaped as `shared/perio.ts` expects (toDetail, indexSets, summarize). */
const perioInputOf = (r: repo.ReadingRow): PerioToothInput => ({
  tooth_number: r.tooth_number,
  skipped: r.skipped,
  implant: r.implant,
  mobility: r.mobility,
  furcation: { b: r.furcation_b, l: r.furcation_l, m: r.furcation_m, d: r.furcation_d },
  phenotype: r.phenotype,
  ktw_b: r.ktw_b,
  ktw_l: r.ktw_l,
  miller_b: r.miller_b,
  miller_l: r.miller_l,
  cej_visible_b: r.cej_visible_b,
  cej_visible_l: r.cej_visible_l,
  step_b: r.step_b,
  step_l: r.step_l,
  sites: Object.fromEntries(r.sites.map((s) => [s.site, s])),
});

const toothDto = (r: repo.ReadingRow) => {
  const input = perioInputOf(r);
  return {
    tooth_number: r.tooth_number,
    skipped: r.skipped,
    implant: r.implant,
    implant_status: r.implant_status,
    mobility: r.mobility,
    furcation: { b: r.furcation_b, l: r.furcation_l, m: r.furcation_m, d: r.furcation_d },
    // v1.16 P12 recession set — Cairo type (P12) is computed here, never stored.
    phenotype: r.phenotype,
    ktw_b: r.ktw_b,
    ktw_l: r.ktw_l,
    miller_b: r.miller_b,
    miller_l: r.miller_l,
    cej_visible_b: r.cej_visible_b,
    cej_visible_l: r.cej_visible_l,
    step_b: r.step_b,
    step_l: r.step_l,
    cairo_b: cairoType(input, 'buccal'),
    cairo_l: cairoType(input, 'lingual'),
    copied_layers: r.copied_layers,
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
          plaque: s.plaque,
          plaque_index: s.plaque_index,
          gingival_index: s.gingival_index,
          mpi: s.mpi,
          mbi: s.mbi,
          recession: recessionOf(s.gingival_margin),
        },
      ])
    ),
  };
};

const inputsOf = (teeth: repo.ReadingRow[]): PerioToothInput[] => teeth.map(perioInputOf);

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
  exam_type: exam.exam_type,
  exam_type_label: exam.exam_type_label,
  examiner: nameOf(exam.examiner),
  encounter_id: exam.encounter_id,
  summary: summaryOf(exam),
  indices: exam.indices,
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
const assertExaminer = async (examinerId: string, actor: Actor, tx?: repo.Tx) => {
  const user = await repo.findUser(examinerId, actor.organization_id, tx);
  if (!user || !user.is_provider || user.status !== 'active') {
    throw validationError([{ field: 'examiner_id', key: 'errors.perio_examiner_invalid' }]);
  }
};

/** Research R2 — the visit must be the same patient's and not cancelled (the documents' shape). */
const assertEncounter = async (encounterId: string, patientId: string, actor: Actor, tx?: repo.Tx) => {
  const encounter = await repo.findEncounter(encounterId, actor.organization_id, tx);
  if (!encounter || encounter.patient_id !== patientId) {
    throw validationError([{ field: 'encounter_id', key: 'errors.encounter_patient_mismatch' }]);
  }
  if (encounter.status === 'cancelled') {
    throw validationError([{ field: 'encounter_id', key: 'errors.encounter_not_linkable' }]);
  }
};

const withResponsibleExamLock = <T>(
  id: string,
  actor: Actor,
  fn: (tx: repo.Tx) => Promise<T>,
  extraEncounterIds: readonly string[] = [],
) => repo.withExamLock(id, actor.organization_id, extraEncounterIds, async (tx) => {
  const exam = await loadExam(id, actor, tx);
  if (CARE_EPISODE_POLICY_MODE === 'strict' && !exam.encounter_id) throw conflict('errors.care_episode_assignment_required');
  if (exam.encounter_id) await assertEncounterProviderResponsible(exam.encounter_id, actor, tx);
  return fn(tx);
});

// ---- exam type (P14) -------------------------------------------------------------------------------------

interface ExamTypeFields {
  exam_type?: PerioExamType;
  exam_type_label?: string | null;
}

/**
 * P14 — a custom exam is named by its label, every other type carries none (a label given with a non-custom
 * type is dropped, not refused). `null` returned means neither field was sent (no change). 422 when a custom
 * exam (new or kept) ends up without a label.
 */
const resolveExamType = (
  data: ExamTypeFields,
  current: { exam_type: PerioExamType; exam_type_label: string | null }
): { exam_type: PerioExamType; exam_type_label: string | null } | null => {
  if (data.exam_type === undefined && data.exam_type_label === undefined) return null;
  const exam_type = data.exam_type ?? current.exam_type;
  if (exam_type !== 'custom') return { exam_type, exam_type_label: null };
  const label = data.exam_type_label !== undefined ? data.exam_type_label : current.exam_type_label;
  if (!label || label.trim() === '') {
    throw new AppError(422, 'errors.perio_custom_label_required', [{ field: 'exam_type_label', key: 'errors.perio_custom_label_required' }]);
  }
  return { exam_type, exam_type_label: label };
};

// ---- endpoints ------------------------------------------------------------------------------------------

export const listExams = async (patientId: string, actor: Actor) => {
  const patient = await repo.findPatient(patientId, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  return (await repo.listForPatient(patientId, actor.organization_id)).map(rowDto);
};

export const getExam = async (id: string, actor: Actor) => toDetail(await loadExam(id, actor));

// ---- history (021 US12, FR-083, research R23) -----------------------------------------------------------

/** One exam's 6 sites per tooth, compacted in `SITE_CODES` order for the heatmap/graph history views. */
const compactSites = (reading: repo.ReadingRow) => {
  const bySite = new Map(reading.sites.map((s) => [s.site, s]));
  const pd: (number | null)[] = [];
  const gm: (number | null)[] = [];
  const bop: boolean[] = [];
  const plaque: (boolean | null)[] = [];
  for (const code of SITE_CODES) {
    const site = bySite.get(code);
    pd.push(site?.probing_depth ?? null);
    gm.push(site?.gingival_margin ?? null);
    bop.push(site?.bleeding ?? false);
    plaque.push(site?.plaque ?? null);
  }
  return { pd, gm, bop, plaque };
};

const historyExamDto = (exam: repo.HistoryExamRow) => ({
  id: exam.id,
  exam_date: isoDate(exam.exam_date),
  exam_type: exam.exam_type,
  exam_type_label: exam.exam_type_label,
  examiner: nameOf(exam.examiner),
  summary: exam.summary,
  assessment: exam.assessment
    ? {
        stage: exam.assessment.stage,
        grade: exam.assessment.grade,
        recall_interval_months: exam.assessment.recall_interval_months,
        next_recall_date: exam.assessment.next_recall_date ? isoDate(exam.assessment.next_recall_date) : null,
      }
    : null,
  teeth: exam.teeth.map((tooth) => ({
    tooth_number: tooth.tooth_number,
    skipped: tooth.skipped,
    implant: tooth.implant,
    mobility: tooth.mobility,
    sites: compactSites(tooth),
  })),
});

/** `GET /patients/:id/perio-history` — every completed exam, oldest first (research R23: graph/history/comparison). */
export const historyForPatient = async (patientId: string, actor: Actor) => {
  const patient = await repo.findPatient(patientId, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  const exams = await repo.findCompletedForHistory(patientId, actor.organization_id);
  return { exams: exams.map(historyExamDto) };
};

export const startExam = async (patientId: string, body: Record<string, unknown>, actor: Actor) => {
  const data = pick(body, EXAM_FIELDS) as {
    exam_date?: string; examiner_id?: string | null; encounter_id?: string | null; notes?: string | null;
  } & ExamTypeFields;
  if (CARE_EPISODE_POLICY_MODE === 'strict' && !data.encounter_id) throw conflict('errors.care_episode_assignment_required');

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

  // Audit F-019 (MVP v1.61.5 section 10 P14): with no type given the exam follows from the earlier ones - the first is Initial, the one after an Initial is a
  // Re-evaluation, any other follows as Maintenance. The clinician can still change it on the exam.
  const earlier = await repo.findLatestCompletedType(patientId, actor.organization_id);
  const defaultType: PerioExamType = earlier === null ? 'initial' : earlier === 'initial' ? 're_evaluation' : 'maintenance';
  const examType = resolveExamType(data, { exam_type: defaultType, exam_type_label: null }) ?? { exam_type: defaultType, exam_type_label: null };

  const timezone = (await repo.findOrganizationTimezone(actor.organization_id))?.timezone ?? 'UTC';
  const exam = await repo.createWithReadings({
    branch_id: actor.branch_id,
    patient_id: patientId,
    encounter_id: data.encounter_id ?? null,
    examiner_id: examinerId,
    exam_date: parseDate(data.exam_date ?? nowInZone(timezone).date),
    notes: data.notes ?? null,
    exam_type: examType.exam_type,
    exam_type_label: examType.exam_type_label,
    readings,
  }, data.encounter_id ? async (tx) => {
    await lockCareEpisodesForEncounters(tx, actor.organization_id, [data.encounter_id as string]);
    await assertEncounterProviderResponsible(data.encounter_id as string, actor, tx);
  } : undefined);
  return toDetail(exam);
};

export const updateHeader = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const data = pick(body, EXAM_FIELDS) as {
    exam_date?: string; examiner_id?: string | null; encounter_id?: string | null; notes?: string | null;
  } & ExamTypeFields;
  const row = await withResponsibleExamLock(id, actor, async (tx) => {
    const exam = await loadExam(id, actor, tx);
    assertDraft(exam);
    if (CARE_EPISODE_POLICY_MODE === 'strict' && data.encounter_id !== undefined && data.encounter_id !== exam.encounter_id) {
      throw conflict('errors.care_episode_assignment_required');
    }

    const update: Prisma.PerioExamUncheckedUpdateInput = {};
    if (data.exam_date) update.exam_date = parseDate(data.exam_date);
    const typeChange = resolveExamType(data, { exam_type: exam.exam_type, exam_type_label: exam.exam_type_label });
    if (typeChange) {
      update.exam_type = typeChange.exam_type;
      update.exam_type_label = typeChange.exam_type_label;
    }
    if (data.examiner_id) {
      await assertExaminer(data.examiner_id, actor, tx);
      update.examiner_id = data.examiner_id;
    }
    if (data.encounter_id !== undefined) {
      if (data.encounter_id) {
        await assertEncounter(data.encounter_id, exam.patient_id, actor, tx);
        await assertEncounterProviderResponsible(data.encounter_id, actor, tx);
      }
      update.encounter_id = data.encounter_id;
    }
    if (data.notes !== undefined) update.notes = data.notes;
    return repo.updateHeader(tx, id, update);
  }, data.encounter_id ? [data.encounter_id] : []);
  return toDetail(row);
};

// ---- tooth save (P4, research R4) -----------------------------------------------------------------------

export interface SiteBody {
  probing_depth?: number | null;
  gingival_margin?: number | null;
  bleeding?: boolean | null;
  suppuration?: boolean | null;
  plaque?: boolean | null;
  plaque_index?: number | null;
  gingival_index?: number | null;
  /** v1.16 P13 — Mombelli's indices; refused (422) on a reading that is not an implant. */
  mpi?: number | null;
  mbi?: number | null;
}

export interface ToothBody {
  skipped?: boolean;
  mobility?: number | null;
  furcation?: Partial<Record<FurcationEntrance, number | null>> | null;
  notes?: string | null;
  sites?: Partial<Record<SiteCode, SiteBody | null>> | null;
  expected_updated_at?: string | null;
  // v1.16 P12 recession set.
  phenotype?: GingivalPhenotype | null;
  ktw_b?: number | null;
  ktw_l?: number | null;
  miller_b?: number | null;
  miller_l?: number | null;
  cej_visible_b?: boolean | null;
  cej_visible_l?: boolean | null;
  step_b?: boolean | null;
  step_l?: boolean | null;
  /** v1.16 P13 — refused (422) on a reading that is not an implant. */
  implant_status?: ImplantPerioStatus | null;
}

/** P13 — mPI/mBI/implant status take a value only on an implant reading; `null` always clears them. */
const implantOnly = (field: string, value: unknown, isImplant: boolean): void => {
  if (value != null && !isImplant) {
    throw new AppError(422, 'errors.perio_implant_only', [{ field, key: 'errors.perio_implant_only' }]);
  }
};

type Changes = Record<string, { before: unknown; after: unknown }>;

const ENTRANCES: readonly FurcationEntrance[] = ['b', 'l', 'm', 'd'];

export const saveTooth = async (examId: string, toothNumber: number, body: ToothBody, actor: Actor) => {
  const { reading, changes, overwritten } = await withResponsibleExamLock(examId, actor, async (tx) => {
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
        throw new AppError(400, 'errors.perio_furcation_entrance', undefined, { tooth: toothInBothNotations(toothNumber), entrance });
      }
    }

    const changes: Changes = {};
    const track = (key: string, before: unknown, after: unknown) => {
      if (before !== after) changes[key] = { before, after };
    };

    // P13: the implant-only fields refuse a value on a reading that is not an implant (null always clears them).
    implantOnly('implant_status', body.implant_status, current.implant);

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
    // P12 — the recession set.
    for (const field of ['phenotype', 'ktw_b', 'ktw_l', 'miller_b', 'miller_l', 'cej_visible_b', 'cej_visible_l', 'step_b', 'step_l'] as const) {
      const value = body[field];
      if (value === undefined) continue;
      update[field] = value as never;
      track(field, current[field], value);
    }
    if (body.implant_status !== undefined) {
      update.implant_status = body.implant_status;
      track('implant_status', current.implant_status, body.implant_status);
    }

    const sites: repo.SiteUpsert[] = [];
    for (const code of SITE_CODES) {
      const given = body.sites?.[code];
      if (!given) continue;
      implantOnly(`sites.${code}.mpi`, given.mpi, current.implant);
      implantOnly(`sites.${code}.mbi`, given.mbi, current.implant);
      const existing = current.sites.find((s) => s.site === code);
      const next: repo.SiteUpsert = {
        site: code,
        probing_depth: 'probing_depth' in given ? (given.probing_depth ?? null) : (existing?.probing_depth ?? null),
        gingival_margin: 'gingival_margin' in given ? (given.gingival_margin ?? null) : (existing?.gingival_margin ?? null),
        bleeding: 'bleeding' in given ? (given.bleeding ?? null) : (existing?.bleeding ?? null),
        suppuration: 'suppuration' in given ? Boolean(given.suppuration) : (existing?.suppuration ?? false),
        plaque: 'plaque' in given ? (given.plaque ?? null) : (existing?.plaque ?? null),
        plaque_index: 'plaque_index' in given ? (given.plaque_index ?? null) : (existing?.plaque_index ?? null),
        gingival_index: 'gingival_index' in given ? (given.gingival_index ?? null) : (existing?.gingival_index ?? null),
        mpi: 'mpi' in given ? (given.mpi ?? null) : (existing?.mpi ?? null),
        mbi: 'mbi' in given ? (given.mbi ?? null) : (existing?.mbi ?? null),
      };
      for (const field of [
        'probing_depth', 'gingival_margin', 'bleeding', 'suppuration', 'plaque', 'plaque_index', 'gingival_index', 'mpi', 'mbi',
      ] as const) {
        if (field in given) {
          track(`sites.${code}.${field}`, existing ? existing[field] : field === 'suppuration' ? false : null, next[field]);
        }
      }
      sites.push(next);
    }

    // R21 — any value a copy left on this tooth is no longer "copied" once it changes.
    const changedLayers = new Set<CopyLayer>();
    for (const key of Object.keys(changes)) {
      if (key === 'skipped') changedLayers.add('skipped');
      else if (key === 'mobility') changedLayers.add('mobility');
      else if (key.startsWith('furcation.')) changedLayers.add('furcation');
      else if (key.endsWith('.probing_depth')) changedLayers.add('pd');
      else if (key.endsWith('.gingival_margin')) changedLayers.add('gm');
      else if (key.endsWith('.bleeding')) changedLayers.add('bleeding');
      else if (key.endsWith('.plaque')) changedLayers.add('plaque');
    }
    if (changedLayers.size > 0 && current.copied_layers.some((l) => changedLayers.has(l as CopyLayer))) {
      update.copied_layers = current.copied_layers.filter((l) => !changedLayers.has(l as CopyLayer));
    }

    const overwritten =
      !!body.expected_updated_at && new Date(body.expected_updated_at).getTime() !== current.updated_at.getTime();
    const reading = await repo.saveReading(tx, current.id, update, sites);

    // P10 — the index sets held anywhere in the exam, recomputed after every tooth save.
    const teethAfter = exam.teeth.map((t) => (t.tooth_number === toothNumber ? reading : t));
    const indices = indexSets(inputsOf(teethAfter));
    await repo.updateHeader(tx, examId, { indices });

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

/** 021 US11 (FR-071): whole years between a date of birth and the exam date, for the grade's bone-loss/age ratio. */
const ageYearsAt = (dateOfBirth: Date | null, examDate: Date): number | null => {
  if (!dateOfBirth) return null;
  let years = examDate.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const anniversary = new Date(Date.UTC(examDate.getUTCFullYear(), dateOfBirth.getUTCMonth(), dateOfBirth.getUTCDate()));
  if (examDate < anniversary) years -= 1;
  return years >= 0 ? years : null;
};

/**
 * 021 US11 (FR-071-078, research R22) — (re)computes `suggested` from this exam's teeth and the assessment's
 * current risk factors, used on completion and on every `PUT /assessment` that can change the suggestion.
 */
const resuggest = async (
  exam: repo.ExamRow,
  actor: Actor,
  risk: { smoking: string | null; diabetes: string | null; hba1c: number | null; teeth_lost_perio: number | null; bone_loss_pct: number | null },
  tx?: repo.Tx
): Promise<AssessResult> => {
  const patient = await repo.findPatientDob(exam.patient_id, actor.organization_id, tx);
  const options: AssessOptions = {
    ageYears: ageYearsAt(patient?.date_of_birth ?? null, exam.exam_date),
    risk: { smoking: risk.smoking as RiskFactors['smoking'], diabetes: risk.diabetes as RiskFactors['diabetes'], hba1c: risk.hba1c },
    boneLossPct: risk.bone_loss_pct,
    teethLostPerio: risk.teeth_lost_perio,
  };
  return assess(inputsOf(exam.teeth), options);
};

export const completeExam = async (id: string, actor: Actor) => {
  const row = await withResponsibleExamLock(id, actor, async (tx) => {
    const exam = await loadExam(id, actor, tx);
    assertPerioTransition(exam.status, 'completed');
    const summary = summarize(inputsOf(exam.teeth));
    const completed = await repo.complete(tx, id, { summary: summary as unknown as Prisma.InputJsonValue, completed_by: actor.id });

    // P19 — create or recompute the assessment in the same transaction (research R22).
    const existing = await repo.findAssessmentByExamId(id, tx);
    if (existing) {
      const suggested = await resuggest(completed, actor, {
        smoking: existing.smoking, diabetes: existing.diabetes,
        hba1c: existing.hba1c ? Number(existing.hba1c) : null,
        teeth_lost_perio: existing.teeth_lost_perio, bone_loss_pct: existing.bone_loss_pct,
      }, tx);
      await repo.updateAssessment(tx, existing.id, { suggested: suggested as unknown as Prisma.InputJsonValue });
    } else {
      const previous = await repo.findPreviousAssessment(exam.patient_id, actor.organization_id, id, tx);
      const risk = {
        smoking: previous?.smoking ?? null,
        diabetes: previous?.diabetes ?? null,
        hba1c: previous?.hba1c ? Number(previous.hba1c) : null,
        teeth_lost_perio: previous?.teeth_lost_perio ?? null,
        bone_loss_pct: null,
      };
      const suggested = await resuggest(completed, actor, risk, tx);
      await repo.createAssessment(tx, {
        perio_exam_id: id,
        patient_id: exam.patient_id,
        branch_id: exam.branch_id,
        suggested: suggested as unknown as Prisma.InputJsonValue,
        smoking: previous?.smoking ?? null,
        diabetes: previous?.diabetes ?? null,
        hba1c: previous?.hba1c ?? null,
        hba1c_date: previous?.hba1c_date ?? null,
        teeth_lost_perio: previous?.teeth_lost_perio ?? null,
      });
    }

    return completed;
  });
  return toDetail(row);
};

export const reopenExam = async (id: string, actor: Actor) => {
  const row = await withResponsibleExamLock(id, actor, async (tx) => {
    const exam = await loadExam(id, actor, tx);
    assertPerioTransition(exam.status, 'draft');
    // P19/§18 — a confirmed assessment goes back to suggested (confirmed values are kept for review).
    await repo.resetAssessmentToSuggested(tx, id);
    return repo.reopen(tx, id);
  });
  return toDetail(row);
};

export const deleteExam = async (id: string, actor: Actor) =>
  withResponsibleExamLock(id, actor, async (tx) => {
    const exam = await loadExam(id, actor, tx);
    if (exam.status !== 'draft' || exam.was_completed) throw conflict('errors.perio_exam_not_deletable');
    return repo.softDelete(tx, id);
  });

// ---- copy from a previous exam (FR-067, research R21) --------------------------------------------------

/** Tooth-level fields a layer copies, or `null` when the layer lives at site level instead. */
const LAYER_TOOTH_FIELDS: Record<CopyLayer, readonly string[] | null> = {
  skipped: ['skipped', 'implant'],
  mobility: ['mobility'],
  furcation: ['furcation_b', 'furcation_l', 'furcation_m', 'furcation_d'],
  pd: null,
  gm: null,
  bleeding: null,
  plaque: null,
};

const LAYER_SITE_FIELD: Partial<Record<CopyLayer, keyof repo.SiteUpsert>> = {
  pd: 'probing_depth',
  gm: 'gingival_margin',
  bleeding: 'bleeding',
  plaque: 'plaque',
};

/** `true`/non-null/non-zero-boolean counts as a value held; `false` and `null` read as empty. */
const isHeld = (value: unknown): boolean => value !== null && value !== undefined && value !== false;

const layerIsEmpty = (teeth: repo.ReadingRow[], layer: CopyLayer): boolean => {
  const toothFields = LAYER_TOOTH_FIELDS[layer];
  if (toothFields) return !teeth.some((t) => toothFields.some((f) => isHeld((t as unknown as Record<string, unknown>)[f])));
  const siteField = LAYER_SITE_FIELD[layer]!;
  return !teeth.some((t) => t.sites.some((s) => isHeld((s as unknown as Record<string, unknown>)[siteField])));
};

/**
 * POST /perio-exams/:id/copy. Refuses (422 `perio.copy_layer_not_empty`) when any requested layer already holds a
 * value anywhere in the draft; a source tooth that is skipped leaves every non-`skipped` layer untouched on that
 * tooth (nothing to copy). One audit entry lists the layers copied.
 */
export const copyLayers = async (examId: string, body: { layers: CopyLayer[]; source_exam_id?: string | null }, actor: Actor) => {
  const { source, touched } = await withResponsibleExamLock(examId, actor, async (tx) => {
    const exam = await loadExam(examId, actor, tx);
    assertDraft(exam);

    const source = await repo.findCompletedForCopy(exam.patient_id, actor.organization_id, body.source_exam_id ?? null, examId, tx);
    if (!source) throw validationError([{ field: 'source_exam_id', key: 'errors.perio_copy_source_not_found' }]);

    for (const layer of body.layers) {
      if (!layerIsEmpty(exam.teeth, layer)) {
        throw new AppError(422, 'perio.copy_layer_not_empty', [{ field: 'layers', key: 'perio.copy_layer_not_empty' }], { layer });
      }
    }

    const touched: { tooth: number; layers: CopyLayer[] }[] = [];
    for (const draftTooth of exam.teeth) {
      const sourceTooth = source.teeth.find((t) => t.tooth_number === draftTooth.tooth_number);
      if (!sourceTooth) continue;

      const toothUpdate: repo.CopyReadingUpdate = {};
      const siteUpdates = new Map<SiteCode, Partial<repo.SiteUpsert>>();
      const layersApplied: CopyLayer[] = [];

      for (const layer of body.layers) {
        if (layer !== 'skipped' && sourceTooth.skipped) continue; // skipped source teeth stay empty on every other layer
        const toothFields = LAYER_TOOTH_FIELDS[layer];
        if (toothFields) {
          for (const field of toothFields) (toothUpdate as Record<string, unknown>)[field] = (sourceTooth as unknown as Record<string, unknown>)[field];
          layersApplied.push(layer);
          continue;
        }
        const siteField = LAYER_SITE_FIELD[layer]!;
        for (const code of SITE_CODES) {
          const sourceSite = sourceTooth.sites.find((s) => s.site === code);
          const value = sourceSite ? (sourceSite as unknown as Record<string, unknown>)[siteField] : null;
          const current = siteUpdates.get(code) ?? {};
          (current as Record<string, unknown>)[siteField] = value ?? null;
          siteUpdates.set(code, current);
        }
        layersApplied.push(layer);
      }

      if (layersApplied.length === 0) continue;
      const sites = Array.from(siteUpdates, ([site, values]) => ({ site, values }));
      await repo.copyIntoReading(tx, draftTooth.id, toothUpdate, sites, layersApplied);
      touched.push({ tooth: draftTooth.tooth_number, layers: layersApplied });
    }

    return { source, touched };
  });

  if (touched.length > 0) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'perio_exam',
      entity_id: examId,
      description: `perio_copy:${body.layers.join(',')} from ${source.id}`,
      changes: { copy: { before: null, after: { source_exam_id: source.id, layers: body.layers, teeth: touched.map((t) => t.tooth) } } },
    });
  }

  return toDetail(await loadExam(examId, actor));
};

/**
 * DELETE /perio-exams/:id/copy?layers=… — clears the values of these layers wherever they are still marked
 * copied (never changed since), removes the layer from `copied_layers`, and is itself audited as an update.
 */
export const undoCopy = async (examId: string, layers: CopyLayer[], actor: Actor) => {
  const touched = await withResponsibleExamLock(examId, actor, async (tx) => {
    const exam = await loadExam(examId, actor, tx);
    assertDraft(exam);

    const touched: number[] = [];
    for (const tooth of exam.teeth) {
      const remove = layers.filter((l) => tooth.copied_layers.includes(l));
      if (remove.length === 0) continue;

      const toothUpdate: Partial<repo.ReadingUpdate> & { implant?: boolean } = {};
      const siteFields: Partial<Pick<repo.SiteUpsert, 'probing_depth' | 'gingival_margin' | 'bleeding' | 'plaque'>> = {};
      for (const layer of remove) {
        const toothFields = LAYER_TOOTH_FIELDS[layer];
        if (toothFields) {
          for (const field of toothFields) (toothUpdate as Record<string, unknown>)[field] = field === 'implant' || field === 'skipped' ? false : null;
          continue;
        }
        const siteField = LAYER_SITE_FIELD[layer]!;
        (siteFields as Record<string, unknown>)[siteField] = null;
      }
      await repo.clearCopiedLayers(tx, tooth.id, remove, toothUpdate, siteFields);
      touched.push(tooth.tooth_number);
    }
    return touched;
  });

  if (touched.length > 0) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'perio_exam',
      entity_id: examId,
      description: `perio_copy_undo:${layers.join(',')}`,
      changes: { copy: { before: { layers, teeth: touched }, after: null } },
    });
  }

  return toDetail(await loadExam(examId, actor));
};

// ---- assessment (021 US11, FR-071-078, research R22) ----------------------------------------------------

type AssessmentRow = Awaited<ReturnType<typeof repo.findAssessmentByExamId>>;

const assessmentDto = (row: NonNullable<AssessmentRow>) => ({
  status: row.status,
  suggested: row.suggested,
  diagnosis: row.diagnosis,
  stage: row.stage,
  extent: row.extent,
  grade: row.grade,
  override_reasons: row.override_reasons,
  smoking: row.smoking,
  diabetes: row.diabetes,
  hba1c: row.hba1c != null ? Number(row.hba1c) : null,
  hba1c_date: row.hba1c_date ? isoDate(row.hba1c_date) : null,
  teeth_lost_perio: row.teeth_lost_perio,
  bone_loss_pct: row.bone_loss_pct,
  recall_interval_months: row.recall_interval_months,
  next_recall_date: row.next_recall_date ? isoDate(row.next_recall_date) : null,
  confirmed_at: row.confirmed_at,
  confirmed_by: row.confirmed_by,
});

export const getAssessment = async (examId: string, actor: Actor) => {
  const exam = await loadExam(examId, actor);
  const row = await repo.findAssessmentByExamId(examId);
  if (!row) throw notFound('errors.perio_assessment_not_found');
  void exam;
  return assessmentDto(row);
};

export interface AssessmentBody {
  smoking?: string | null;
  diabetes?: string | null;
  hba1c?: number | null;
  hba1c_date?: string | null;
  teeth_lost_perio?: number | null;
  bone_loss_pct?: number | null;
  diagnosis?: string | null;
  stage?: string | null;
  extent?: string | null;
  grade?: string | null;
  override_reasons?: Record<string, string> | null;
  recall_interval_months?: number | null;
  confirm?: boolean;
}

const CONFIRMABLE_FIELDS = ['diagnosis', 'stage', 'extent', 'grade'] as const;

/**
 * PUT /perio-exams/:id/assessment — risk factors / radiographic bone loss (recomputes `suggested`), and the
 * clinician's confirm-or-override of each suggested value plus the chosen recall interval (rules P19-P20).
 * The exam must be completed (409 `perio.exam_not_completed`); an override of a confirmable field needs a
 * reason (422 `perio.override_reason_required`); `confirm: true` needs every field a periodontitis suggestion
 * needs (422 `perio.assessment_incomplete`).
 */
export const updateAssessment = async (examId: string, body: AssessmentBody, actor: Actor) => {
  const result = await withResponsibleExamLock(examId, actor, async (tx) => {
    const exam = await loadExam(examId, actor, tx);
    if (exam.status !== 'completed') throw conflict('errors.perio_exam_not_completed');
    const existing = await repo.findAssessmentByExamId(examId, tx);
    if (!existing) throw notFound('errors.perio_assessment_not_found');

    const risk = {
      smoking: body.smoking !== undefined ? body.smoking : existing.smoking,
      diabetes: body.diabetes !== undefined ? body.diabetes : existing.diabetes,
      hba1c: body.hba1c !== undefined ? body.hba1c : existing.hba1c != null ? Number(existing.hba1c) : null,
      teeth_lost_perio: body.teeth_lost_perio !== undefined ? body.teeth_lost_perio : existing.teeth_lost_perio,
      bone_loss_pct: body.bone_loss_pct !== undefined ? body.bone_loss_pct : existing.bone_loss_pct,
    };
    const suggested = await resuggest(exam, actor, risk, tx);

    const update: Prisma.PerioAssessmentUncheckedUpdateInput = {
      suggested: suggested as unknown as Prisma.InputJsonValue,
      smoking: risk.smoking as $Enums.SmokingStatus | null,
      diabetes: risk.diabetes as $Enums.DiabetesStatus | null,
      hba1c: risk.hba1c,
      hba1c_date: body.hba1c_date !== undefined ? (body.hba1c_date ? parseDate(body.hba1c_date) : null) : existing.hba1c_date,
      teeth_lost_perio: risk.teeth_lost_perio,
      bone_loss_pct: risk.bone_loss_pct,
    };

    if (body.recall_interval_months !== undefined) update.recall_interval_months = body.recall_interval_months;

    if (body.confirm) {
      const confirmedValues: Record<string, string | null> = {};
      for (const field of CONFIRMABLE_FIELDS) {
        const sent = body[field];
        confirmedValues[field] = sent !== undefined ? sent : ((suggested as unknown as Record<string, unknown>)[field] as string | null);
      }

      const needsFullSet = confirmedValues.diagnosis === 'periodontitis';
      const requiredFields: readonly string[] = needsFullSet ? CONFIRMABLE_FIELDS : ['diagnosis'];
      for (const field of requiredFields) {
        if (confirmedValues[field] == null) {
          throw new AppError(422, 'perio.assessment_incomplete', [{ field, key: 'perio.assessment_incomplete' }]);
        }
      }

      const overrideReasons: Record<string, string> = {};
      for (const field of CONFIRMABLE_FIELDS) {
        const confirmedValue = confirmedValues[field];
        const suggestedValue = (suggested as unknown as Record<string, unknown>)[field] as string | null;
        if (confirmedValue != null && confirmedValue !== suggestedValue) {
          const reason = body.override_reasons?.[field];
          if (!reason || reason.trim() === '') {
            throw new AppError(422, 'perio.override_reason_required', [{ field, key: 'perio.override_reason_required' }]);
          }
          overrideReasons[field] = reason;
        }
      }

      if (body.recall_interval_months != null && !RECALL_INTERVALS.includes(body.recall_interval_months as never)) {
        throw validationError([{ field: 'recall_interval_months', key: 'errors.perio_recall_interval_invalid' }]);
      }

      update.status = 'confirmed';
      update.diagnosis = confirmedValues.diagnosis as $Enums.PerioDiagnosis | null;
      update.stage = confirmedValues.stage as $Enums.PerioStage | null;
      update.extent = confirmedValues.extent as $Enums.PerioExtent | null;
      update.grade = confirmedValues.grade as $Enums.PerioGrade | null;
      update.override_reasons = (Object.keys(overrideReasons).length > 0 ? overrideReasons : null) as Prisma.InputJsonValue;
      update.confirmed_at = new Date();
      update.confirmed_by = actor.id;

      if (update.recall_interval_months != null) {
        update.next_recall_date = addMonthsUtc(exam.exam_date, update.recall_interval_months as number);
      }
    }

    const updated = await repo.updateAssessment(tx, existing.id, update);
    return updated;
  });

  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'perio_exam',
    entity_id: examId,
    description: `perio_assessment:${examId}`,
    changes: { assessment: { before: null, after: { confirm: Boolean(body.confirm) } } },
  });

  return assessmentDto(result);
};

/** `date + months` in UTC calendar months (no timezone — the exam date is a plain date). */
const addMonthsUtc = (date: Date, months: number): Date => {
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, date.getUTCDate()));
  return result;
};
