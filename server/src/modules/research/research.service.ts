/**
 * Spec §10/§14 research analytics (v1.16, 021 research R26, US15, FR-093/094/095). Pure read endpoints behind
 * `perio_chart:analyze` (Owner/Admin/Doctor) — nothing here writes. Built on top of `perioService.getExam`, which
 * already resolves organisation scope and the completed exam's detail DTO (header, 32 teeth, sites).
 */
import { AppError, badRequest, notFound } from '../../shared/errors';
import { blandAltman, chiSquare2x2, icc21, pearson, rootLengthMm, surfaceAreas, type SitePair } from '../../shared/perio-research';
import * as perioService from '../perio/perio.service';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

type ExamDetail = Awaited<ReturnType<typeof perioService.getExam>>;

const assertCompleted = (exam: ExamDetail) => {
  if (exam.status !== 'completed') throw badRequest('errors.perio_exam_not_completed');
};

// ---- surface areas (FR-093) ----------------------------------------------------------------------------------

export const surfaceAreasForExam = async (examId: string, actor: Actor) => {
  const exam = await perioService.getExam(examId, actor);
  assertCompleted(exam);

  const sites = exam.teeth.flatMap((tooth) => {
    if (tooth.skipped) {
      return [{ tooth: tooth.tooth_number, attachmentLevel: null, rootLengthMm: rootLengthMm(tooth.tooth_number), bleeding: false, missing: true }];
    }
    return Object.values(tooth.sites).map((site) => ({
      tooth: tooth.tooth_number,
      attachmentLevel: site.attachment_level,
      rootLengthMm: rootLengthMm(tooth.tooth_number),
      bleeding: Boolean(site.bleeding),
      missing: false,
    }));
  });

  const result = surfaceAreas(sites);
  return {
    exam_id: exam.id,
    total_mm2: round2(result.totalMm2),
    total_cm2: round2(result.totalMm2 / 100),
    lost_mm2: round2(result.lostMm2),
    lost_cm2: round2(result.lostMm2 / 100),
    lost_percent: round2(result.lostPercent),
    inflamed_mm2: round2(result.inflamedMm2),
    inflamed_cm2: round2(result.inflamedMm2 / 100),
    inflamed_percent: round2(result.inflamedPercent),
  };
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

// ---- calibration between two exams (FR-094) -------------------------------------------------------------------

const MEASURES = ['probing_depth', 'gingival_margin', 'attachment_level'] as const;
type Measure = (typeof MEASURES)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

const sharedSitePairs = (examA: ExamDetail, examB: ExamDetail, measure: Measure): (SitePair & { tooth: number; site: string })[] => {
  const teethB = new Map(examB.teeth.map((t) => [t.tooth_number, t]));
  const pairs: (SitePair & { tooth: number; site: string })[] = [];
  for (const toothA of examA.teeth) {
    const toothB = teethB.get(toothA.tooth_number);
    if (!toothB || toothA.skipped || toothB.skipped) continue;
    for (const [site, siteA] of Object.entries(toothA.sites)) {
      const siteB = toothB.sites[site as keyof typeof toothB.sites];
      if (!siteB) continue;
      const v1 = siteA[measure];
      const v2 = siteB[measure];
      if (v1 == null || v2 == null) continue;
      pairs.push({ value1: v1, value2: v2, tooth: toothA.tooth_number, site });
    }
  }
  return pairs;
};

const assertTwoExams = async (examId1: string, examId2: string, actor: Actor) => {
  const [examA, examB] = await Promise.all([perioService.getExam(examId1, actor), perioService.getExam(examId2, actor)]);
  if (examA.patient_id !== examB.patient_id) throw badRequest('errors.perio_research_different_patients');
  return { examA, examB };
};

export const calibration = async (examId1: string, examId2: string, actor: Actor) => {
  const { examA, examB } = await assertTwoExams(examId1, examId2, actor);
  assertCompleted(examA);
  assertCompleted(examB);

  if (examA.examiner.id === examB.examiner.id) throw new AppError(422, 'perio.calibration_same_examiner');

  const measures = Object.fromEntries(
    MEASURES.map((measure) => {
      const pairs = sharedSitePairs(examA, examB, measure);
      const icc = pairs.length >= 2 ? icc21(pairs) : null;
      const ba = pairs.length >= 1 ? blandAltman(pairs) : null;
      const largestDifferences = [...pairs]
        .map((p) => ({ tooth: p.tooth, site: p.site, value1: p.value1, value2: p.value2, diff: Math.abs(p.value1 - p.value2) }))
        .sort((a, b) => b.diff - a.diff)
        .slice(0, 10);
      return [
        measure,
        {
          n: pairs.length,
          icc,
          bland_altman: ba
            ? { bias: round2(ba.bias), sd: round2(ba.sd), lower_limit: round2(ba.lowerLimit), upper_limit: round2(ba.upperLimit) }
            : null,
          largest_differences: largestDifferences,
        },
      ];
    })
  );

  const daysApart = Math.abs(new Date(examA.exam_date).getTime() - new Date(examB.exam_date).getTime()) / DAY_MS;

  return {
    exam_a: { id: examA.id, exam_date: examA.exam_date, examiner: examA.examiner },
    exam_b: { id: examB.id, exam_date: examB.exam_date, examiner: examB.examiner },
    days_apart: Math.round(daysApart),
    warning: daysApart > 7 ? 'perio.calibration_exams_far_apart' : null,
    measures,
  };
};

// ---- change statistics between two exams (FR-095) ---------------------------------------------------------

export const change = async (examId1: string, examId2: string, actor: Actor) => {
  const { examA, examB } = await assertTwoExams(examId1, examId2, actor);
  assertCompleted(examA);
  assertCompleted(examB);

  const depthPairs = sharedSitePairs(examA, examB, 'probing_depth');
  const bleedingTable = sharedBleedingTable(examA, examB);

  const depthChangePairs: SitePair[] = [];
  const teethB = new Map(examB.teeth.map((t) => [t.tooth_number, t]));
  for (const toothA of examA.teeth) {
    const toothB = teethB.get(toothA.tooth_number);
    if (!toothB || toothA.skipped || toothB.skipped) continue;
    for (const [site, siteA] of Object.entries(toothA.sites)) {
      const siteB = toothB.sites[site as keyof typeof toothB.sites];
      if (!siteB || siteA.probing_depth == null || siteB.probing_depth == null) continue;
      depthChangePairs.push({ value1: siteB.probing_depth - siteA.probing_depth, value2: siteB.bleeding ? 1 : 0 });
    }
  }

  const correlation = depthChangePairs.length >= 3 ? pearson(depthChangePairs) : null;
  const chiSquare = chiSquare2x2(bleedingTable.a, bleedingTable.b, bleedingTable.c, bleedingTable.d);

  return {
    exam_a: { id: examA.id, exam_date: examA.exam_date },
    exam_b: { id: examB.id, exam_date: examB.exam_date },
    depth_sites_compared: depthPairs.length,
    depth_change_vs_bleeding_change: correlation ? { r: round4(correlation.r), n: correlation.n, p: round4(correlation.p) } : null,
    bleeding_association: {
      table: bleedingTable,
      chi_square: round4(chiSquare.chiSquare),
      df: chiSquare.df,
      p: round4(chiSquare.p),
    },
  };
};

const round4 = (n: number): number => Math.round(n * 10000) / 10000;

/** 2x2 table of bleeding-at-A x bleeding-at-B, for shared sites across both exams. */
const sharedBleedingTable = (examA: ExamDetail, examB: ExamDetail) => {
  const teethB = new Map(examB.teeth.map((t) => [t.tooth_number, t]));
  let a = 0;
  let b = 0;
  let c = 0;
  let d = 0;
  for (const toothA of examA.teeth) {
    const toothB = teethB.get(toothA.tooth_number);
    if (!toothB || toothA.skipped || toothB.skipped) continue;
    for (const [site, siteA] of Object.entries(toothA.sites)) {
      const siteB = toothB.sites[site as keyof typeof toothB.sites];
      if (!siteB) continue;
      if (siteA.bleeding && siteB.bleeding) a++;
      else if (siteA.bleeding && !siteB.bleeding) b++;
      else if (!siteA.bleeding && siteB.bleeding) c++;
      else d++;
    }
  }
  return { a, b, c, d };
};

export const assertExamExists = async (examId: string, actor: Actor) => {
  const exam = await perioService.getExam(examId, actor).catch(() => null);
  if (!exam) throw notFound('errors.perio_exam_not_found');
  return exam;
};
