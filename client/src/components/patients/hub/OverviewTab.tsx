import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Activity, AlertTriangle, Calendar, ClipboardList, FileText, Wallet, HeartPulse, Search, Stethoscope, User } from 'lucide-react';
import type * as patientsApi from '../../../api/patients';
import type { PerioSummaryFigures } from '../../../api/perio';
import { usePermissions } from '../../../hooks/usePermissions';
import { useToothLabelMode } from '../../../hooks/useToothLabelMode';
import { useFormatTime } from '../../../utils/time';
import { summaryLine } from '../../intake/intake';
import { useAuth } from '../../../context/AuthContext';
import { formatMoney } from '../../../utils/money';
import { ToothHistoryDrawer } from '../ToothHistoryDrawer';
import { toothLabelOf } from '../../dental/teeth';
import { Badge, Button, Card, Chip, DetailCard, DetailRow, EmptyState, cn, type BadgeVariant } from '../../ui';
import type { HubTab } from './hubTabs';
import { dateLocale } from '../../../utils/date';
import { RecentPrescriptionsCard } from '../../prescriptions/RecentPrescriptionsCard';

export interface OverviewTabProps {
  summary: patientsApi.PatientSummary;
  onOpenTab: (tab: HubTab) => void;
  onOpenAppointment: (appointmentId: string) => void;
  onOpenDocument: (documentId: string) => void;
}

const VISIT_VARIANT: Record<string, BadgeVariant> = { in_progress: 'info', completed: 'success', cancelled: 'danger' };
const APPOINTMENT_VARIANT: Record<string, BadgeVariant> = { scheduled: 'neutral', confirmed: 'info', awaiting_payment: 'danger', checked_in: 'warning', in_progress: 'info' };

const rowLink = 'flex w-full flex-wrap items-center gap-x-ds-3 gap-y-ds-1 rounded-sm px-ds-2 py-ds-2 text-start text-md text-text hover:bg-table-header focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** The layout of a row that opens nothing (audit AUD-20: another provider's record under own scope). */
const rowStatic = 'flex w-full flex-wrap items-center gap-x-ds-3 gap-y-ds-1 px-ds-2 py-ds-2 text-start text-md text-text';

/** A row button: the same look as a row link, for items that open a dialog or another tab; `null` = a plain row. */
const RowButton = ({ onClick, children }: { onClick: (() => void) | null; children: ReactNode }) =>
  onClick ? (
    <Button variant="ghost" className={cn(rowLink, 'h-auto justify-start font-normal')} onClick={onClick}>
      {children}
    </Button>
  ) : (
    <div className={rowStatic}>{children}</div>
  );

/** A row link to a page; `null` = a plain row. */
const RowLink = ({ to, children }: { to: string | null; children: ReactNode }) =>
  to ? (
    <Link to={to} className={rowLink}>
      {children}
    </Link>
  ) : (
    <div className={rowStatic}>{children}</div>
  );

const Empty = ({ icon, title }: { icon: ReactNode; title: string }) => <EmptyState icon={icon} title={title} className="py-ds-4" />;

type Trend = 'improved' | 'stable' | 'worse';

/** Lower is better for every figure shown (bleeding, deep sites, mean depth). */
const trendOf = (now: number | null | undefined, before: number | null | undefined): { delta: number; trend: Trend } | null => {
  if (now == null || before == null) return null;
  const delta = Math.round((now - before) * 10) / 10;
  return { delta, trend: delta < 0 ? 'improved' : delta > 0 ? 'worse' : 'stable' };
};

const TREND_CLASS: Record<Trend, string> = { improved: 'text-compare-improved', stable: 'text-compare-stable', worse: 'text-compare-worse' };

/**
 * 021 contracts/ui.md §2 (FR-004): the clinical snapshot — one card per part of the summary the user may read, each
 * item opening its source. Parts the user may not read are absent from the summary and have no card.
 */
export function OverviewTab({ summary, onOpenTab, onOpenAppointment, onOpenDocument }: OverviewTabProps) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const { can, canFully } = usePermissions();
  const { user } = useAuth();
  // v1.29 (audit 2026-10-19, AUD-20): the hub lists every visit and appointment of the patient; with own scope only the
  // reader's own open (another provider's record would answer 404).
  const opensVisit = (provider: patientsApi.SummaryPerson, status: string) => canFully('encounters', 'read') || provider.id === user?.id || status === 'in_progress';
  const opensAppointment = (provider: patientsApi.SummaryPerson) => canFully('appointments', 'read') || provider.id === user?.id;
  const [labelMode] = useToothLabelMode();
  // 021 US2: the tooth whose history is open (from a tooth of the *Conditions by type* card).
  const [historyTooth, setHistoryTooth] = useState<number | null>(null);
  const arabic = i18n.language.startsWith('ar');
  const locale = dateLocale(i18n.language);
  const { patient } = summary;
  const has = (key: keyof patientsApi.PatientSummary) => key in summary;
  const dayFmt = (date: string) => new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString(locale);
  const stampFmt = (iso: string) => new Date(iso).toLocaleDateString(locale);
  const person = (p: patientsApi.SummaryPerson) => (arabic && p.name_ar ? p.name_ar : p.name);
  const visitLink = (id: string) => `/encounters/${id}?from=overview`;

  const alerts = [
    { key: 'allergies', label: t('patient_profile.alert_allergies'), items: patient.allergies ?? [] },
    { key: 'chronic', label: t('patient_profile.alert_chronic'), items: patient.chronic_conditions ?? [] },
    { key: 'medications', label: t('patient_profile.alert_medications'), items: patient.current_medications ?? [] },
    // MVP v1.41 §7 rule 7 (audit 2026-10-25 CLN-01).
    { key: 'medical_notes', label: t('patient_profile.alert_medical_notes'), items: patient.medical_notes?.trim() ? [patient.medical_notes.trim()] : [] },
  ].filter((a) => a.items.length > 0);

  const conditions = Object.entries(summary.conditions_by_type ?? {})
    .filter(([, n]) => (n ?? 0) > 0)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));

  const perio = summary.perio;
  const figures: { key: keyof PerioSummaryFigures; label: string; unit: string }[] = [
    { key: 'bop_pct', label: t('hub.overview.perio_bop'), unit: '%' },
    { key: 'sites_ge4', label: t('hub.overview.perio_sites4'), unit: '' },
    { key: 'mean_pd', label: t('hub.overview.perio_mean_pd'), unit: ` ${t('hub.overview.mm')}` },
  ];

  const conditionTeeth = (type: string) => summary.condition_teeth?.[type as keyof NonNullable<patientsApi.PatientSummary['condition_teeth']>] ?? [];

  const intake = summary.intake;
  const intakeSource =
    intake?.appointment_id && can('appointments', 'read')
      ? { kind: 'appointment' as const, id: intake.appointment_id }
      : intake?.encounter_id && can('encounters', 'read')
        ? { kind: 'encounter' as const, id: intake.encounter_id }
        : null;
  const intakeText = intake ? summaryLine(intake, t) || t('hub.overview.intake_note_only') : '';

  return (
    <div className="grid grid-cols-1 gap-ds-5 lg:grid-cols-2">
      <Card title={t('hub.overview.alerts')}>
        {alerts.length === 0 ? (
          <Empty icon={<AlertTriangle />} title={t('hub.overview.empty_alerts')} />
        ) : (
          <dl className="space-y-ds-3">
            {alerts.map((a) => (
              <div key={a.key}>
                <dt className="text-[12px] font-semibold uppercase tracking-wide text-danger-text">{a.label}</dt>
                <dd className="mt-1 text-md text-text">{a.items.join(', ')}</dd>
              </div>
            ))}
          </dl>
        )}
        {/* 053 phase 1b (RX21): what the patient said about allergies when none are listed. */}
        {!patient.allergies?.length && (
          <p className="mt-ds-3 text-sm text-text-secondary" data-testid="allergy-status-line">
            {t('prescriptions.panel.allergies')}: {t(patient.allergy_status === 'none_known' ? 'patients.allergy_status.none_known' : 'patients.allergy_status.unknown')}
          </p>
        )}
      </Card>

      {/* 053 phase 1b (MVP v1.51 §28 RX19–RX20): the last prescriptions with *Print* and *Repeat* (Prescriptions Read). */}
      {has('prescriptions') && (
        <RecentPrescriptionsCard
          summary={summary.prescriptions ?? null}
          canPrint={can('prescriptions', 'print')}
          canWrite={can('prescriptions', 'write')}
        />
      )}

      {has('open_findings') && (
        <Card title={t('hub.overview.findings')}>
          {!summary.open_findings?.length ? (
            <Empty icon={<Search />} title={t('hub.overview.empty_findings')} />
          ) : (
            <ul className="space-y-ds-1">
              {summary.open_findings.map((f) => (
                <li key={f.id}>
                  <Link to={visitLink(f.encounter_id)} className={rowLink}>
                    <span className="font-medium">{arabic && f.name_ar ? f.name_ar : f.name}</span>
                    {f.code && <span className="text-sm text-text-secondary" dir="ltr">{f.code}</span>}
                    <Badge variant={f.certainty === 'suspected' ? 'warning' : 'info'}>{t(`encounter.findings.certainty.${f.certainty}`)}</Badge>
                    {f.tooth_numbers.length > 0 && <span className="text-sm text-text-secondary">{t('hub.overview.teeth', { teeth: f.tooth_numbers.map((n) => toothLabelOf(n, labelMode)).join(', ') })}</span>}
                    {/* 021 US7 (FR-048): the side of a finding without teeth. */}
                    {f.laterality && <span className="text-sm text-text-secondary">{t(`encounter.findings.side_named.${f.laterality}`)}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {has('conditions_by_type') && (
        <Card title={t('hub.overview.conditions')}>
          {conditions.length === 0 ? (
            <Empty icon={<Activity />} title={t('hub.overview.empty_conditions')} />
          ) : (
            <ul className="space-y-ds-1">
              {conditions.map(([type, count]) => (
                <li key={type} className="flex flex-wrap items-center gap-x-ds-2">
                  <div className="min-w-0 flex-1">
                    <RowButton onClick={() => onOpenTab('chart')}>
                      <span className="font-medium">{t(`dental.condition_type.${type}`)}</span>
                      <span className="text-sm text-text-secondary">{t('hub.overview.teeth_count', { count })}</span>
                    </RowButton>
                  </div>
                  {/* 021 US2 (FR-012): each tooth opens its history. */}
                  {conditionTeeth(type).length > 0 && (
                    <span className="flex flex-wrap gap-ds-1 pe-ds-2">
                      {conditionTeeth(type).map((n) => {
                        const label = toothLabelOf(n, labelMode);
                        return (
                          <Chip key={n} size="sm" aria-label={t('toothHistory.open_for', { label })} title={t('toothHistory.open_for', { label })} onClick={() => setHistoryTooth(n)}>
                            {label}
                          </Chip>
                        );
                      })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {has('intake') && (
        <Card title={t('hub.overview.intake')}>
          {!intake ? (
            <Empty icon={<HeartPulse />} title={t('hub.overview.empty_intake')} />
          ) : (
            <div className="space-y-ds-2">
              {intakeSource?.kind === 'appointment' ? (
                <RowButton onClick={() => onOpenAppointment(intakeSource.id)}>
                  <span dir="auto">{intakeText}</span>
                </RowButton>
              ) : intakeSource?.kind === 'encounter' ? (
                <Link to={visitLink(intakeSource.id)} className={rowLink}>
                  <span dir="auto">{intakeText}</span>
                </Link>
              ) : (
                <p className="px-ds-2 text-md text-text" dir="auto">
                  {intakeText}
                </p>
              )}
              <p className="px-ds-2 text-sm text-text-secondary">{t('hub.overview.intake_recorded', { date: stampFmt(intake.created_at), name: intake.recorded_by.name })}</p>
            </div>
          )}
        </Card>
      )}

      {has('active_plans') && (
        <Card title={t('hub.overview.plans')}>
          {!summary.active_plans?.length ? (
            <Empty icon={<ClipboardList />} title={t('hub.overview.empty_plans')} />
          ) : (
            <ul className="space-y-ds-1">
              {summary.active_plans.map((plan) => {
                const pct = plan.total_items > 0 ? Math.round((plan.completed_items / plan.total_items) * 100) : 0;
                return (
                  <li key={plan.id}>
                    <Link to={`/treatment-plans/${plan.id}?from=overview`} className={cn(rowLink, 'flex-col items-stretch')}>
                      <span className="flex flex-wrap items-center gap-ds-2">
                        <span className="font-medium">{plan.title}</span>
                        <span className="text-sm text-text-secondary" dir="ltr">{plan.plan_number}</span>
                        <Badge variant="info">{t(`treatment_plan.status.${plan.status}`)}</Badge>
                      </span>
                      <span className="flex items-center gap-ds-3">
                        <span
                          role="progressbar"
                          aria-valuemin={0}
                          aria-valuemax={plan.total_items}
                          aria-valuenow={plan.completed_items}
                          aria-label={t('hub.overview.plan_progress', { done: plan.completed_items, count: plan.total_items })}
                          className="h-1.5 flex-1 overflow-hidden rounded-pill bg-table-header"
                        >
                          <span className="block h-full rounded-pill bg-primary" style={{ width: `${pct}%` }} />
                        </span>
                        <span className="text-sm text-text-secondary">{t('hub.overview.plan_progress', { done: plan.completed_items, count: plan.total_items })}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}

      {has('perio') && (
        <Card title={t('hub.overview.perio')}>
          {!perio ? (
            <Empty icon={<Stethoscope />} title={t('hub.overview.empty_perio')} />
          ) : (
            <div className="space-y-ds-3">
              <Link to={`/patients/${patient.id}/perio/${perio.last_exam.id}?from=overview`} className={rowLink}>
                <span className="font-medium">{t('hub.overview.perio_last', { date: dayFmt(perio.last_exam.exam_date) })}</span>
                <span className="text-sm text-text-secondary">{person(perio.last_exam.examiner)}</span>
              </Link>
              <dl className="grid grid-cols-3 gap-ds-3 px-ds-2">
                {figures.map((f) => {
                  const now = perio.last_exam.summary?.[f.key] as number | null | undefined;
                  const change = trendOf(now, perio.previous_exam?.summary?.[f.key] as number | null | undefined);
                  return (
                    <div key={f.key} className="min-w-0">
                      <dt className="text-[12px] font-semibold uppercase tracking-wide text-text-secondary">{f.label}</dt>
                      <dd className="mt-1 text-lg font-semibold text-text tabular-nums" dir="ltr">
                        {now == null ? '—' : `${now}${f.unit}`}
                      </dd>
                      {change && (
                        <dd className={cn('text-sm', TREND_CLASS[change.trend])}>
                          <span dir="ltr" className="tabular-nums">
                            {change.delta > 0 ? `+${change.delta}` : change.delta < 0 ? `−${Math.abs(change.delta)}` : '±0'}
                          </span>{' '}
                          <span>{t(`hub.overview.trend.${change.trend}`)}</span>
                        </dd>
                      )}
                    </div>
                  );
                })}
              </dl>
              {perio.previous_exam && <p className="px-ds-2 text-sm text-text-secondary">{t('hub.overview.perio_since', { date: dayFmt(perio.previous_exam.exam_date) })}</p>}
              {perio.assessment?.stage && (
                <p className="px-ds-2">
                  <Badge variant="info">{t('hub.header.stage_grade', { stage: perio.assessment.stage, grade: perio.assessment.grade ?? '—' })}</Badge>
                </p>
              )}
            </div>
          )}
        </Card>
      )}

      {has('recent_encounters') && (
        <Card title={t('hub.overview.visits')}>
          {!summary.recent_encounters?.length ? (
            <Empty icon={<Stethoscope />} title={t('hub.overview.empty_visits')} />
          ) : (
            <ul className="space-y-ds-1">
              {summary.recent_encounters.map((e) => (
                <li key={e.id}>
                  <RowLink to={opensVisit(e.provider, e.status) ? visitLink(e.id) : null}>
                    <span className="font-medium" dir="ltr">{e.encounter_number}</span>
                    <span className="text-sm text-text-secondary">{dayFmt(e.date)}</span>
                    <span className="text-sm text-text-secondary">{person(e.provider)}</span>
                    <Badge variant={VISIT_VARIANT[e.status] ?? 'neutral'}>{t(`encounters.statuses.${e.status}`)}</Badge>
                    {e.chief_complaint && <span className="w-full truncate text-sm text-text-secondary">{e.chief_complaint}</span>}
                  </RowLink>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {has('upcoming_appointments') && (
        <Card title={t('hub.overview.appointments')}>
          {!summary.upcoming_appointments?.length ? (
            <Empty icon={<Calendar />} title={t('hub.overview.empty_appointments')} />
          ) : (
            <ul className="space-y-ds-1">
              {summary.upcoming_appointments.map((a) => (
                <li key={a.id}>
                  <RowButton onClick={opensAppointment(a.provider) ? () => onOpenAppointment(a.id) : null}>
                    <span className="font-medium">
                      {dayFmt(a.date)} <span dir="ltr">{fmt(a.start_time)}</span>
                    </span>
                    <span className="text-sm text-text-secondary">{person(a.provider)}</span>
                    <Badge variant={APPOINTMENT_VARIANT[a.status] ?? 'neutral'}>{t(`appointments.statuses.${a.status}`)}</Badge>
                  </RowButton>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {has('recent_documents') && (
        <Card title={t('hub.overview.documents')}>
          {!summary.recent_documents?.length ? (
            <Empty icon={<FileText />} title={t('hub.overview.empty_documents')} />
          ) : (
            <ul className="space-y-ds-1">
              {summary.recent_documents.map((d) => (
                <li key={d.id}>
                  <RowButton onClick={() => onOpenDocument(d.id)}>
                    <span className="font-medium">{d.title || d.file_name}</span>
                    <span className="text-sm text-text-secondary">{t(`documents.categories.${d.category}`, { defaultValue: d.category })}</span>
                    <span className="text-sm text-text-secondary">{stampFmt(d.created_at)}</span>
                  </RowButton>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {/* 022 US5 (FR-010): what the patient owes — the card exists only where the summary carries the balance (Invoices Read). */}
      {summary.balance && (
        <Card title={t('hub.overview.billing')}>
          <dl className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
            {([
              ['outstanding', summary.balance.outstanding],
              ['billed', summary.balance.billed],
              ['paid', summary.balance.paid],
              ['insurer_pending', summary.balance.insurer_pending],
              // MVP §12 rule 20: owed back to the patient after a credit note on a share already paid — only when there is any.
              ...(Number(summary.balance.credit_due) > 0 ? ([['credit_due_patient', summary.balance.credit_due]] as const) : []),
            ] as const).map(([key, value]) => (
              <DetailRow
                key={key}
                label={t(`billing.${key}`)}
                value={
                  <span className={cn(key === 'outstanding' && Number(value) > 0 && 'font-semibold text-danger-text', key === 'credit_due_patient' && 'font-semibold text-info-text')}>
                    {formatMoney(value, summary.balance?.currency ?? user?.organization?.currency ?? 'SAR', i18n.language)}
                  </span>
                }
              />
            ))}
          </dl>
          <div className="mt-ds-3">
            <Button size="sm" variant="secondary" onClick={() => onOpenTab('billing')}>
              <Wallet className="h-4 w-4" aria-hidden="true" />
              {t('hub.overview.open_billing')}
            </Button>
          </div>
        </Card>
      )}

      <DetailCard title={t('hub.overview.details')}>
        <DetailRow label={t('add_patient.email')} icon={<User />} value={patient.email || t('patient_profile.na')} />
        <DetailRow label={t('add_patient.dob')} icon={<Calendar />} value={patient.date_of_birth ? dayFmt(patient.date_of_birth) : t('patient_profile.na')} />
        <DetailRow label={t('patient_profile.last_visit')} icon={<Calendar />} value={patient.last_visit_date ? dayFmt(patient.last_visit_date) : t('patient_profile.na')} />
        <DetailRow
          label={t('patient_profile.tags')}
          full
          value={
            patient.tags?.length ? (
              <span className="flex flex-wrap gap-ds-1">
                {patient.tags.map((tag) => (
                  <Badge key={tag}>{tag}</Badge>
                ))}
              </span>
            ) : (
              <span className="text-text-faint">{t('patient_profile.no_tags')}</span>
            )
          }
        />
      </DetailCard>

      <ToothHistoryDrawer open={historyTooth !== null} patientId={patient.id} toothNumber={historyTooth} onClose={() => setHistoryTooth(null)} />
    </div>
  );
}

export default OverviewTab;
