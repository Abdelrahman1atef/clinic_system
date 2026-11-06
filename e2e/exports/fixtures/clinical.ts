/**
 * 062 export harness: the clinical documents' fixtures - plain data typed with the client's API types. The sources are built the way the pages build them
 * (DentalChartSection `chartReportSource`, PerioExam `perioReportSource` / `stabilityReportSource`, Encounter `visitReportSource`): those functions are not exported
 * by the pages (a page cannot be imported under node), so the same few lines are repeated here, with the page named beside each. A change in a page's source
 * is a change to make here too.
 */
import type { TFunction } from 'i18next';
import type { Tooth, PlannedToothItem } from '@client/api/dental';
import type { PerioAssessment, PerioSummaryFigures } from '@client/api/perio';
import type { Biopsy, SkinLesion } from '@client/api/derm';
import type { ChartReportSource, PerioReportSource, ReportLine, ReportPatientHeader, StabilityReportSource, VisitReportSource } from '@client/reports/builders';
import { perioReadingLines, recallLines, stagingLines, targetLines } from '@client/reports/builders';
import { summarizeChart } from '@client/components/dental/summary';
import { printLabelMode, toothLabelOf, toothWithSurfacesOf, type LabelMode } from '@client/components/dental/teeth';
import { adultTeeth, conditionFor, workFor } from '@client/test/components/dental/fixtures';
import { drugLine, doseLine } from '@client/components/prescriptions/labels';
import { issued } from '@client/test/components/prescriptions/fixtures';

export type Lang = 'en' | 'ar';

/** The clinic's tooth notation: the preference's default (Universal). */
export const LABEL_MODE: LabelMode = 'universal';

export const patient: ReportPatientHeader = {
  id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي', date_of_birth: '1990-05-01', gender: 'female',
};

const notationOf = (t: TFunction) => t('reports.tooth_notation', { notation: t(`dental.label_mode.${printLabelMode(LABEL_MODE)}`) });

// ---- chart (components/dental/DentalChartSection.tsx chartReportSource) --------------------------------------------------------

const planned = (id: string, name: string, kind: PlannedToothItem['dental_kind'], surfaces: string[]): PlannedToothItem => ({
  id, plan_id: 'tp1', plan_number: 'TP-2026-00001', name, dental_kind: kind, surfaces, status: 'planned', scheduled_date: null,
});

export const chartTeeth = (): Tooth[] =>
  adultTeeth({
    3: { conditions: [conditionFor({ id: 'c3', tooth_record_id: 't3', condition: 'caries', surfaces: ['O'] })], planned: [planned('pl3', 'Composite filling', 'filling', ['O'])] },
    14: {
      conditions: [conditionFor({ id: 'c14', tooth_record_id: 't14', condition: 'caries', surfaces: ['M', 'O'] }), conditionFor({ id: 'c14b', tooth_record_id: 't14', condition: 'pulpitis', severity: 'severe' })],
      planned: [planned('pl14', 'Root canal treatment', 'root_canal', [])],
    },
    15: { conditions: [conditionFor({ id: 'c15', tooth_record_id: 't15', condition: 'fracture' })], planned: [planned('pl15', 'Scaling and polishing', null, [])] },
    19: { procedures: [workFor('filling', ['O', 'M'])] },
    30: { procedures: [workFor('crown'), workFor('root_canal')] },
  });

export const chartSource = (t: TFunction): ChartReportSource => {
  const teeth = chartTeeth();
  const summary = summarizeChart(teeth);
  const mode = printLabelMode(LABEL_MODE);
  return {
    patient,
    notation: notationOf(t),
    conditions: summary.by_type.map(({ condition, teeth: count }) => ({ label: t(`dental.condition_type.${condition}`), value: `${count}` })),
    existingWork: summary.by_kind.map(({ kind, teeth: count }) => ({ label: t(`dental.procedure_kind.${kind}`), value: `${count}` })),
    plannedWork: teeth
      .filter((tooth) => (tooth.planned?.length ?? 0) > 0)
      .map((tooth) => ({
        label: toothLabelOf(tooth.tooth_number, mode),
        value: [...new Set((tooth.planned ?? []).map((item) => (item.dental_kind ? t(`dental.procedure_kind.${item.dental_kind}`) : item.name)))].join(', '),
      })),
    findings: [],
  };
};

// ---- perio (pages/PerioExam.tsx) ------------------------------------------------------------------------------------------------

export const SITES = { mb: 3, b: 2, db: 3, ml: 3, l: 2, dl: 3 };
export const perioTeeth = () => [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 18, 19, 20, 21, 28, 29, 30, 31].map((tooth_number) => ({ tooth_number, sites: SITES as Record<string, unknown> }));

export const perioSummary = (): PerioSummaryFigures => ({
  bop_pct: 24, mean_pd: 3.2, mean_cal: 3.6, sites_ge4: 31, sites_ge6: 4, mobile_teeth: 2, furcation_teeth: 1, measured_teeth: 22, measured_sites: 132, plaque_pct: 38,
  mean_pi: 1.2, mean_gi: 1.1, mean_mpi: null, mean_mbi: null, recession_sites: 6,
});

export const assessment = (): PerioAssessment => ({
  status: 'confirmed',
  suggested: { diagnosis: 'periodontitis', stage: 'stage_2', extent: 'generalized', grade: 'grade_b', recall_interval_months: 3, reasons: [], missing: [] },
  diagnosis: 'periodontitis', stage: 'stage_2', extent: 'generalized', grade: 'grade_b', override_reasons: null, smoking: 'none', diabetes: 'none', hba1c: null, hba1c_date: null,
  teeth_lost_perio: null, bone_loss_pct: 25, recall_interval_months: 3, next_recall_date: '2027-02-05', confirmed_at: '2026-11-05T09:30:00.000Z', confirmed_by: 'u2',
});

/** pages/PerioExam.tsx summaryLines (not exported). */
const summaryLines = (summary: PerioSummaryFigures, t: TFunction): ReportLine[] => {
  const lines: ReportLine[] = [];
  if (summary.bop_pct !== null) lines.push({ label: t('perio.summary.bop'), value: `${summary.bop_pct}%` });
  if (summary.mean_pd !== null) lines.push({ label: t('perio.summary.mean_pd'), value: `${summary.mean_pd}` });
  if (summary.mean_cal !== null) lines.push({ label: t('perio.summary.mean_cal'), value: `${summary.mean_cal}` });
  lines.push({ label: t('perio.summary.sites_ge4'), value: `${summary.sites_ge4}` });
  lines.push({ label: t('perio.summary.sites_ge6'), value: `${summary.sites_ge6}` });
  return lines;
};

export const perioSource = (t: TFunction): PerioReportSource => ({
  patient,
  notation: notationOf(t),
  readings: perioReadingLines(perioTeeth(), LABEL_MODE),
  summary: summaryLines(perioSummary(), t),
  staging: stagingLines(assessment(), t as never),
  recall: recallLines(assessment(), t as never),
});

export const stabilitySource = (t: TFunction): StabilityReportSource => ({
  patient,
  staging: stagingLines(assessment(), t as never),
  targets: targetLines(perioSummary(), t as never),
});

// ---- visit summary (pages/Encounter.tsx visitReportSource) ----------------------------------------------------------------------

export const COMPLAINT = { en: 'Pain on the upper right side when chewing', ar: 'ألم في الجهة العلوية اليمنى عند المضغ' };

interface VisitDiagnosis { name: string; name_ar: string; kind: 'diagnosis' | 'symptom' | 'sign' | 'chronic_condition'; tooth_numbers: number[] }
const DIAGNOSES: VisitDiagnosis[] = [
  { name: 'Deep caries', name_ar: 'تسوس عميق', kind: 'diagnosis', tooth_numbers: [3, 14] },
  { name: 'Irreversible pulpitis', name_ar: 'التهاب اللب غير العكوس', kind: 'diagnosis', tooth_numbers: [14] },
  { name: 'Pain on biting', name_ar: 'ألم عند العض', kind: 'symptom', tooth_numbers: [] },
];
interface VisitProcedure { name: string; tooth_number: number; tooth_surface: string[]; total_price: string }
const PROCEDURES: VisitProcedure[] = [
  { name: 'Composite filling', tooth_number: 3, tooth_surface: ['O'], total_price: '250.00' },
  { name: 'Root canal treatment', tooth_number: 14, tooth_surface: [], total_price: '900.00' },
];

export const visitSource = (t: TFunction, lang: Lang): VisitReportSource => {
  const mode = printLabelMode(LABEL_MODE);
  return {
    patient,
    complaint: COMPLAINT[lang],
    intake: [{ label: t('reports.visit.intake'), value: `${t('intake.short.bp')} 120/80 · ${t('intake.short.pulse')} 72 · ${t('intake.short.temp')} 36.8` }],
    notation: notationOf(t),
    // as the page builds it: `d.name` (never name_ar), the kind translated
    findings: DIAGNOSES.map((d) => ({
      label: d.tooth_numbers.length > 0 ? `${d.name} (${d.tooth_numbers.map((n) => toothLabelOf(n, mode)).join(', ')})` : d.name,
      value: t(`encounter.findings.kind.${d.kind}`),
    })),
    // as the page builds it: the stored price string
    procedures: PROCEDURES.map((p) => ({ label: `${p.name} (${toothWithSurfacesOf(p.tooth_number, p.tooth_surface, mode)})`, value: `${p.total_price}` })),
    plan: [{ label: 'Full mouth rehabilitation', value: t('treatment_plan.status.accepted') }],
    followUp: [{ label: t('reports.visit.follow_up'), value: '2026-11-19' }],
    prescriptions: [issued({ print_language: lang })].flatMap((p) => p.items.map((item) => ({ label: `${p.number ?? ''} · ${drugLine(item, t)}`, value: doseLine(item, t) }))),
  };
};

// ---- skin summary (components/derm/SkinWorkspace.tsx) ---------------------------------------------------------------------------

const lesion = (over: Partial<SkinLesion>): SkinLesion => ({
  id: 'l1', patient_id: 'p1', number: 1, body_site: 'trunk', side: 'left', view: 'back', pos_x: 0.4, pos_y: 0.4, lesion_type: 'naevus', size_mm: 7, colour: 'brown', border: 'irregular',
  distribution: 'single', note: null, status: 'active', status_on: null, warning_abcde: true, clinical_concern: false, first_encounter_id: null, created_by: { id: 'u2', name: 'Dina Doctor' },
  created_at: '2026-10-01T08:00:00.000Z', updated_at: '2026-11-05T08:00:00.000Z', photo_count: 2, open_biopsy: false, latest_observation: null, ...over,
});

const observation = (over: Partial<NonNullable<SkinLesion['latest_observation']>>): NonNullable<SkinLesion['latest_observation']> => ({
  id: 'o1', lesion_id: 'l1', encounter_id: null, observed_on: '2026-11-05', size_mm: 7, dermoscopy_note: null, note: null, recorded_by: { id: 'u2', name: 'Dina Doctor' },
  created_at: '2026-11-05T08:00:00.000Z', asymmetry: 'yes', border_irregular: 'yes', colour_varied: 'no', diameter_6mm: 'yes', evolving: 'not_assessed', ...over,
});

export const skinLesions = (): SkinLesion[] => [
  lesion({ latest_observation: observation({}) }),
  lesion({ id: 'l2', number: 2, body_site: 'face', side: 'right', view: 'front', lesion_type: 'papule', size_mm: 3, warning_abcde: false, status: 'resolved', photo_count: 0, latest_observation: observation({ id: 'o2', lesion_id: 'l2', observed_on: '2026-10-20', size_mm: 3, asymmetry: 'no', border_irregular: 'no', diameter_6mm: 'no' }) }),
  lesion({ id: 'l3', number: 3, body_site: 'forearm_wrist', side: 'left', view: 'front', lesion_type: 'plaque', size_mm: null, warning_abcde: false, photo_count: 0, latest_observation: null }),
];

export const skinBiopsies = (): Record<string, Biopsy[]> => ({
  l1: [
    {
      id: 'b1', lesion_id: 'l1', encounter_id: null, procedure_id: null, taken_on: '2026-11-01', method: 'punch', laboratory: 'City Lab', specimen_label: 'S-1', status: 'resulted', cancel_reason: null,
      diagnosis: { item_id: null, code: 'D22.5', name: 'Melanocytic naevus of trunk', name_ar: 'وحمة صبغية في الجذع', text: null }, margins: 'clear', resulted_on: '2026-11-04', report_document_id: null,
      patient_informed_on: null, patient_informed_how: null, recorded_by: { id: 'u2', name: 'Dina Doctor' }, resulted_by: { id: 'u2', name: 'Dina Doctor' },
    },
  ],
});
