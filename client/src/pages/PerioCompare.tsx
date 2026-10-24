import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, GitCompare } from 'lucide-react';
import * as perioApi from '../api/perio';
import { isApiError } from '../api/client';
import { useToothLabelMode } from '../hooks/useToothLabelMode';
import { ARCH_TEETH, screenSites, type Arch } from '../components/perio/layout';
import { compareExams, type ClosedPocketSite, type NeedsTreatmentSite, type PerioSide, type SiteChange, type SummaryDelta } from '../components/perio/metrics';
import { PERMANENT_TEETH, toothLabel, type LabelMode } from '../components/dental/teeth';
import { PatientStrip } from '../components/patients/PatientStrip';
import { useStripPatient } from '../components/patients/stripPatient';
import { backLink } from '../components/patients/backLink';
import { PerioGraph } from '../components/perio/PerioGraph';
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Select, Skeleton, StatCard, StatsGrid, cn } from '../components/ui';
import { dateLocale } from '../utils/date';

const ROWS: { id: string; arch: Arch; side: PerioSide }[] = [
  { id: 'upper-buccal', arch: 'upper', side: 'buccal' },
  { id: 'upper-palatal', arch: 'upper', side: 'lingual' },
  { id: 'lower-lingual', arch: 'lower', side: 'lingual' },
  { id: 'lower-buccal', arch: 'lower', side: 'buccal' },
];

const signed = (value: number | null, decimals = false) =>
  value == null ? '—' : `${value > 0 ? '+' : ''}${decimals ? value.toFixed(1) : value}`;

/** Spec §10 P9 / 019 contracts/ui.md §4: two completed exams side by side — PD changes per site and summary deltas. */
export default function PerioCompare() {
  const { patientId = '' } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [labelMode] = useToothLabelMode();
  const [rows, setRows] = useState<perioApi.PerioExamRow[] | null>(null);
  const [exams, setExams] = useState<{ a: perioApi.PerioExamDetail; b: perioApi.PerioExamDetail } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const arabic = i18n.language.startsWith('ar');
  // 021 FR-031 / FR-032: the patient strip, and *Back to patient* to the hub tab it came from (Periodontal by default).
  const stripPatient = useStripPatient(patientId || null);
  const back = backLink(params.get('from'), patientId, { tab: 'perio' });

  useEffect(() => {
    perioApi
      .list(patientId)
      .then((all) => setRows(all.filter((row) => row.status === 'completed').sort((x, y) => (y.exam_date + (y.completed_at ?? '')).localeCompare(x.exam_date + (x.completed_at ?? '')))))
      .catch((err: unknown) => {
        setRows([]);
        setError(isApiError(err) ? err.message : t('errors.unexpected'));
      });
  }, [patientId, t]);

  const idA = params.get('a') ?? rows?.[1]?.id ?? '';
  const idB = params.get('b') ?? rows?.[0]?.id ?? '';

  useEffect(() => {
    if (!idA || !idB) {
      setExams(null);
      return;
    }
    let cancelled = false;
    Promise.all([perioApi.get(idA), perioApi.get(idB)])
      .then(([first, second]) => {
        if (cancelled) return;
        // `a` is always the earlier exam, whatever order the two were picked in.
        const swap = first.exam_date > second.exam_date;
        setExams({ a: swap ? second : first, b: swap ? first : second });
      })
      .catch((err: unknown) => !cancelled && setError(isApiError(err) ? err.message : t('errors.unexpected')));
    return () => {
      cancelled = true;
    };
  }, [idA, idB, t]);

  const comparison = useMemo(() => (exams ? compareExams(exams.a.teeth, exams.b.teeth) : null), [exams]);
  const changes = useMemo(() => new Map<string, SiteChange>((comparison?.changes ?? []).map((c) => [`${c.tooth_number}:${c.site}`, c])), [comparison]);

  const dateText = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString(dateLocale(i18n.language));
  const options = (rows ?? []).map((row) => ({
    value: row.id,
    label: `${dateText(row.exam_date)} · ${arabic && row.examiner.name_ar ? row.examiner.name_ar : row.examiner.name}`,
  }));

  const pick = (key: 'a' | 'b') => (e: React.ChangeEvent<HTMLSelectElement>) => {
    const next = new URLSearchParams(params);
    next.set('a', key === 'a' ? e.target.value : idA);
    next.set('b', key === 'b' ? e.target.value : idB);
    setParams(next, { replace: true });
  };

  const header = (
    <>
      <PageHeader
        icon={<GitCompare />}
        title={t('perio.compare.title')}
        actions={
          <Button variant="ghost" onClick={() => navigate(back.to)}>
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
            {back.kind === 'today' ? t('visit.back.today') : t('perio.exam.back')}
          </Button>
        }
      />
      {stripPatient && <PatientStrip patient={stripPatient} hubTab="perio" className="rounded-md border border-border bg-surface px-ds-4" />}
    </>
  );

  if (rows === null) {
    return (
      <div className="space-y-ds-4">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton variant="block" />
      </div>
    );
  }

  if (rows.length < 2) {
    return (
      <div className="space-y-ds-5">
        {header}
        {error && <Alert variant="error">{error}</Alert>}
        <EmptyState icon={<GitCompare />} title={t('perio.compare.need_two')} />
      </div>
    );
  }

  return (
    <div className="space-y-ds-5">
      {header}
      {error && <Alert variant="error" onDismiss={() => setError(null)}>{error}</Alert>}
      <Card>
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Select name="exam_a" label={t('perio.compare.exam_a')} value={idA} options={options} onChange={pick('a')} />
          <Select name="exam_b" label={t('perio.compare.exam_b')} value={idB} options={options} onChange={pick('b')} />
        </div>
      </Card>

      {comparison && exams && (
        <>
          <Card title={t('perio.compare.delta')}>
            <div className="mb-ds-3 flex flex-wrap items-center gap-ds-3 text-sm text-text-secondary">
              <span>{t('perio.compare.flagged')}</span>
              <Badge variant="danger">{t('perio.compare.worse')}</Badge>
              <Badge variant="success">{t('perio.compare.better')}</Badge>
            </div>
            {comparison.changes.length === 0 && <Alert variant="info" className="mb-ds-3">{t('perio.compare.no_sites')}</Alert>}
            <div className="overflow-x-auto">
              <div role="grid" dir="ltr" aria-label={t('perio.compare.title')} data-testid="perio-compare-grid" style={{ minWidth: '1100px' }}>
                {(['upper', 'lower'] as Arch[]).map((arch) => (
                  <div key={arch} className="mb-ds-4">
                    <div role="row" className="flex">
                      {ARCH_TEETH[arch].map((n) => (
                        <div key={n} role="columnheader" className="flex-1 text-center text-sm font-semibold">
                          {toothLabel(PERMANENT_TEETH[n - 1], labelMode)}
                        </div>
                      ))}
                    </div>
                    {ROWS.filter((row) => row.arch === arch).map((row) => (
                      <div key={row.id} role="row" data-row-id={row.id} className="flex">
                        {ARCH_TEETH[arch].map((n, column) => (
                          <div key={n} role="presentation" className="flex flex-1">
                            {screenSites(column, row.side).map((site) => {
                              const change = changes.get(`${n}:${site}`);
                              return (
                                <div
                                  key={site}
                                  role="gridcell"
                                  data-tooth={n}
                                  data-site={site}
                                  data-flag={change?.flag ?? undefined}
                                  aria-label={change ? `${toothLabel(PERMANENT_TEETH[n - 1], labelMode)} ${t(`perio.site.${site}`)}: ${change.pd_a} → ${change.pd_b}` : undefined}
                                  className={cn(
                                    'flex h-7 flex-1 items-center justify-center border border-border text-sm tabular-nums',
                                    change?.flag === 'worse' && 'bg-danger-bg font-semibold text-danger-text',
                                    change?.flag === 'better' && 'bg-success-bg font-semibold text-success-text'
                                  )}
                                >
                                  {change ? signed(change.delta_pd) : ''}
                                </div>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </Card>

          <SummaryDeltas delta={comparison.summary_delta} />
          <ClosedPockets sites={comparison.closed_pockets} labelMode={labelMode} />
          <NeedsTreatment sites={comparison.needs_treatment} labelMode={labelMode} />
          <Card title={t('perio.compare.overlay')}>
            <PerioGraph exam={exams.b} compareWith={exams.a} labelMode={labelMode} />
          </Card>
        </>
      )}
    </div>
  );
}

/** FR-082 — sites now ≤ 4 mm without bleeding that were ≥ 5 mm, or 4 mm with bleeding. */
function ClosedPockets({ sites, labelMode }: { sites: readonly ClosedPocketSite[]; labelMode: LabelMode }) {
  const { t } = useTranslation();
  return (
    <Card title={t('perio.compare.closed_pockets')} data-testid="perio-closed-pockets">
      {sites.length === 0 ? (
        <p className="text-sm text-text-secondary">{t('perio.compare.closed_pockets_empty')}</p>
      ) : (
        <ul className="flex flex-wrap gap-ds-2" dir="ltr">
          {sites.map((site) => (
            <li key={`${site.tooth_number}-${site.site}`}>
              <Badge variant="success">
                {toothLabel(PERMANENT_TEETH[site.tooth_number - 1], labelMode)} {site.site} {site.pd_a}→{site.pd_b}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** FR-082 — the later exam's sites ≥ 5 mm, then 4 mm with bleeding, deepest first. */
function NeedsTreatment({ sites, labelMode }: { sites: readonly NeedsTreatmentSite[]; labelMode: LabelMode }) {
  const { t } = useTranslation();
  return (
    <Card title={t('perio.compare.needs_treatment')} data-testid="perio-needs-treatment">
      {sites.length === 0 ? (
        <p className="text-sm text-text-secondary">{t('perio.compare.needs_treatment_empty')}</p>
      ) : (
        <ol className="flex flex-wrap gap-ds-2" dir="ltr">
          {sites.map((site, i) => (
            <li key={`${site.tooth_number}-${site.site}`}>
              <Badge variant="danger">
                {i + 1}. {toothLabel(PERMANENT_TEETH[site.tooth_number - 1], labelMode)} {site.site} {site.pd}
                {site.bop ? ` · ${t('perio.compare.bop')}` : ''}
              </Badge>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function SummaryDeltas({ delta }: { delta: SummaryDelta }) {
  const { t } = useTranslation();
  return (
    <section aria-label={t('perio.exam.summary')} data-testid="perio-summary-delta">
      <StatsGrid>
        <StatCard label={t('perio.summary.bop')} value={`${signed(delta.bop_pct, true)}${delta.bop_pct == null ? '' : '%'}`} />
        <StatCard label={t('perio.summary.mean_pd')} value={signed(delta.mean_pd, true)} />
        <StatCard label={t('perio.summary.mean_cal')} value={signed(delta.mean_cal, true)} />
        <StatCard label={t('perio.summary.sites_ge4')} value={signed(delta.sites_ge4)} />
        <StatCard label={t('perio.summary.sites_ge6')} value={signed(delta.sites_ge6)} />
        <StatCard label={t('perio.summary.mobile')} value={signed(delta.mobile_teeth)} />
        <StatCard label={t('perio.summary.furcation')} value={signed(delta.furcation_teeth)} />
        <StatCard label={t('perio.summary.measured')} value={signed(delta.measured_teeth)} />
      </StatsGrid>
    </section>
  );
}
