import { useContext, type ReactNode } from 'react';
import { CalendarPlus, CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Appointment } from '../../api/patients';
import type { Diagnosis, EncounterDetail } from '../../api/encounters';
import type { Tooth } from '../../api/dental';
import type { DocumentDto } from '../../api/documents';
import type { PlanSummary } from '../../api/treatment-plans';
import type { PerioExamRow } from '../../api/perio';
import type { Intake } from '../../api/intake';
import type { Prescription } from '../../api/prescriptions';
import type { VisitDocument } from '../../api/visit-documents';
import { summaryLine } from '../intake/intake';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { toothLabel, toothLabelOf } from '../dental/teeth';
import { conditionName } from '../dental/chartText';
import { Alert, Button, Card } from '../ui';
import { AuthContext } from '../../context/AuthContext';
import { formatMoney } from '../../utils/money';
import { summaryWarnings } from './summaryWarnings';
import type { StepId } from './visitSteps';
import { dateLocale } from '../../utils/date';

export interface VisitSummaryCardProps {
  encounter: EncounterDetail;
  findings: Diagnosis[];
  teeth: Tooth[];
  plans: PlanSummary[];
  documents: DocumentDto[];
  /** 021 FR-028: the periodontal exams linked to the visit; absent when the user may not read them (no row then). */
  perioExams?: PerioExamRow[] | null;
  /** 053 (MVP v1.51 §9 rule 16): the visit's prescriptions; absent without Prescriptions Read (no row then). Never a warning. */
  prescriptions?: Pick<Prescription, 'id' | 'number' | 'status' | 'items'>[] | null;
  /** v1.63.14 (MVP §29 VD12): the visit's medical reports; absent without Visit Documents Read (no row then). Never a warning. */
  visitDocuments?: Pick<VisitDocument, 'id' | 'number' | 'status'>[] | null;
  /** Opens the medical report dialog from the row. */
  onOpenVisitDocuments?: () => void;
  /** 020: the visit's intake (`null` or absent = none recorded, or not loaded yet). */
  intake?: Intake | null;
  notesDirty: boolean;
  followUp: { follow_up_needed: boolean; follow_up_date: string };
  /** `null` = not loaded (or not allowed): no booking warning then. */
  upcomingAppointments: Appointment[] | null;
  followUpCard: ReactNode;
  canComplete: boolean;
  onComplete: () => void;
  onBookFollowUp?: () => void;
  busy?: boolean;
  /** 053: `prescription` opens the visit's *Prescription* section. */
  onGoTo: (step: StepId | 'prescription') => void;
}

const KINDS = ['diagnosis', 'symptom', 'sign', 'chronic_condition'] as const;

/**
 * 018 research R6 (FR-012 to FR-014): the recap of the visit before completing it — what was recorded, soft
 * warnings for what was not, the follow-up and *Complete visit* (051, MVP v1.49: *Close visit*). Fed by the page's state,
 * no requests of its own.
 */
export function VisitSummaryCard({
  encounter, findings, teeth, plans, documents, perioExams, prescriptions, visitDocuments, onOpenVisitDocuments, intake = null, notesDirty, followUp, upcomingAppointments, followUpCard, canComplete, onComplete,
  onBookFollowUp, onGoTo, busy = false,
}: VisitSummaryCardProps) {
  const { t, i18n } = useTranslation();
  const [labelMode] = useToothLabelMode();
  const warnings = summaryWarnings({ encounter, findings, notesDirty, followUp, upcomingAppointments });
  // 021 FR-028 (ui §5, MVP §9 rule 16): an empty row says *None* — every row alike since smoke walk 1 (the 018 rows said
  // "Not recorded", the 020 intake row too). The warnings above say what is missing.
  const none = <span className="text-text-secondary">{t('encounter.summary.none')}</span>;
  const examDate = (date: string) => new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString(dateLocale(i18n.language));
  // 020: the recorded values in one line; an intake with only a note shows the note.
  const intakeText = intake ? summaryLine(intake, t) || intake.notes : null;

  const active = encounter.procedures.filter((p) => p.status !== 'cancelled');
  // Final walk 2026-10-23: the total with the clinic's currency, like every other amount (it read a bare 180.00).
  const currency = useContext(AuthContext)?.user?.organization?.currency ?? 'SAR';
  const total = formatMoney(active.reduce((sum, p) => sum + (Number(p.total_price) || 0), 0), currency, i18n.language);

  const added = teeth.flatMap((tooth) =>
    tooth.conditions.filter((c) => c.encounter_id === encounter.id).map((c) => ({ id: c.id, text: `${toothLabel(tooth, labelMode)} · ${conditionName(c, t)}` }))
  );

  const planIds = new Set([...plans.filter((p) => p.encounter_id === encounter.id).map((p) => p.id), ...active.flatMap((p) => (p.treatment_plan_id ? [p.treatment_plan_id] : []))]);
  const visitPlans = plans.filter((p) => planIds.has(p.id));

  // `action` replaces the *Go to* button (v1.63.14: the medical reports' row opens their dialog, it is not a section).
  const row = (step: StepId | 'prescription', label: string, value: ReactNode, action?: { label: string; onClick: () => void }) => (
    <div key={step + label} className="flex items-start justify-between gap-ds-3 border-b border-border py-ds-3 last:border-b-0">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-text-secondary">{label}</p>
        <div className="mt-1 break-words text-md text-text">{value}</div>
      </div>
      <Button variant="ghost" size="sm" className="shrink-0" onClick={action ? action.onClick : () => onGoTo(step)} aria-label={`${action?.label ?? t('encounter.summary.go_to')}: ${label}`}>
        {action?.label ?? t('encounter.summary.go_to')}
      </Button>
    </div>
  );

  return (
    <Card title={t('encounter.summary.title')}>
      <div className="space-y-ds-4">
        {warnings.length > 0 && (
          <Alert variant="warning">
            <ul className="space-y-ds-1" data-testid="summary-warnings">
              {warnings.map((w) => (
                <li key={w} className="flex flex-wrap items-center gap-ds-2">
                  <span>{t(`encounter.summary.warning.${w}`)}</span>
                  {w === 'follow_up_not_booked' && onBookFollowUp && (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={onBookFollowUp}>
                      <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                      {t('encounter.book_follow_up')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Alert>
        )}

        <div>
          {/* 051 (MVP v1.49 §9 rule 16): the complaint, the intake and the findings live in the one *Diagnosis* section. */}
          {row('diagnosis', t('encounter.chief_complaint'), encounter.chief_complaint?.trim() || encounter.clinical_notes?.trim() ? (
            <>
              {encounter.chief_complaint && <p>{encounter.chief_complaint}</p>}
              {encounter.clinical_notes && <p className="text-text-secondary">{encounter.clinical_notes}</p>}
            </>
          ) : none)}

          {/* 020 (FR-011): the intake is optional — a row, never a warning. */}
          {row('diagnosis', t('intake.title'), intakeText || none)}

          {row('diagnosis', t('encounter.steps.findings'), findings.length === 0 ? none : (
            <ul className="space-y-ds-1">
              {KINDS.filter((k) => findings.some((f) => f.kind === k)).map((k) => (
                <li key={k}>
                  <span className="font-medium">{t(`encounter.findings.groups.${k}`)}: </span>
                  {findings
                    .filter((f) => f.kind === k)
                    // 021 US7 (FR-048): a finding's side goes with its name.
                    .map((f) => (f.laterality ? t('encounter.findings.with_side', { name: f.name, side: t(`encounter.findings.side_named.${f.laterality}`) }) : f.name))
                    .join(', ')}
                </li>
              ))}
            </ul>
          ))}

          {row('chart', t('encounter.summary.conditions_added'), added.length === 0 ? none : (
            <ul className="space-y-ds-1">{added.map((c) => <li key={c.id}>{c.text}</li>)}</ul>
          ))}

          {/* 053 (MVP v1.51 §9 rule 16): "RX-… (n drugs)" per prescription not cancelled — a row, never a warning. */}
          {prescriptions != null && row('prescription', t('prescriptions.summary.row'), prescriptions.filter((p) => p.status !== 'cancelled').length === 0 ? none : (
            <ul className="space-y-ds-1" data-testid="summary-prescriptions">
              {prescriptions.filter((p) => p.status !== 'cancelled').map((p) => (
                <li key={p.id}>
                  {p.number ? <span dir="ltr">{p.number}</span> : t('prescriptions.statuses.draft')}
                  <span className="text-text-secondary"> · {t('prescriptions.summary.drugs', { count: p.items.length })}</span>
                </li>
              ))}
            </ul>
          ))}

          {/* v1.63.14 (MVP §29 VD12): "MR-… · Issued" per medical report - a row that opens the reports' dialog, never a warning. */}
          {visitDocuments != null && onOpenVisitDocuments && row('summary', t('visitDocuments.summary.row'), visitDocuments.length === 0 ? none : (
            <ul className="space-y-ds-1" data-testid="summary-visit-documents">
              {visitDocuments.map((d) => (
                <li key={d.id}>
                  <Button variant="ghost" size="sm" className="h-auto p-0 font-medium text-primary hover:underline" onClick={onOpenVisitDocuments}>
                    <span dir="ltr">{d.number}</span>
                  </Button>
                  <span className="text-text-secondary"> · {t(`visitDocuments.statuses.${d.status}`)}</span>
                </li>
              ))}
            </ul>
          ), { label: t('visitDocuments.summary.open'), onClick: onOpenVisitDocuments })}

          {row('procedures', t('encounter.procedures'), active.length === 0 ? none : (
            <>
              <ul className="space-y-ds-1">
                {active.map((p) => (
                  <li key={p.id}>
                    {p.name}
                    {p.tooth_number !== null && <span className="text-text-secondary"> · {toothLabelOf(p.tooth_number, labelMode)}</span>}
                    <span className="text-text-secondary"> · <span dir="ltr">{p.total_price}</span></span>
                  </li>
                ))}
              </ul>
              <p className="mt-ds-2 font-semibold">{t('encounter.summary.visit_total')}: <span dir="ltr">{total}</span></p>
            </>
          ))}

          {row('plan', t('encounter.summary.plans'), visitPlans.length === 0 ? none : (
            <ul className="space-y-ds-1">{visitPlans.map((p) => <li key={p.id}>{p.plan_number} · {p.title}</li>)}</ul>
          ))}

          {perioExams != null && row('chart', t('encounter.summary.perio_exams'), perioExams.length === 0 ? none : (
            <ul className="space-y-ds-1">
              {perioExams.map((exam) => (
                <li key={exam.id}>
                  {examDate(exam.exam_date)} · {t(`perio.exam.status.${exam.status}`)}
                  {exam.summary?.bop_pct != null && <span className="text-text-secondary"> · {t('perio.section.bop')} <span dir="ltr">{`${exam.summary.bop_pct.toFixed(1)}%`}</span></span>}
                </li>
              ))}
            </ul>
          ))}

          {row('chart', t('encounter.summary.documents'), documents.length === 0 ? none : (
            <ul className="space-y-ds-1">{documents.map((d) => <li key={d.id}>{d.title || d.file_name}</li>)}</ul>
          ))}
        </div>

        {followUpCard}

        {canComplete && (
          <div className="flex justify-end">
            <Button disabled={busy} onClick={onComplete}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {t('encounter.actions.complete')}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

export default VisitSummaryCard;
