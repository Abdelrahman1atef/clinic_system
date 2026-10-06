import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, History, Pause, Play, Repeat } from 'lucide-react';
import * as perioApi from '../api/perio';
import type { PerioHistoryExam } from '../api/perio';
import { isApiError } from '../api/client';
import { useToothLabelMode } from '../hooks/useToothLabelMode';
import { addMonths } from '../utils/date';
import { PatientStrip } from '../components/patients/PatientStrip';
import { useStripPatient } from '../components/patients/stripPatient';
import { backLink } from '../components/patients/backLink';
import { PerioHeatmap } from '../components/perio/PerioHeatmap';
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Skeleton } from '../components/ui';

const TIMELAPSE_MS = 1200;

export type Timeliness = 'early' | 'on_time' | 'late';

/** Research R23 — ±30 days against the interval chosen at the exam before. `null` without a chosen interval. */
export const timelinessOf = (previousDate: string, previousIntervalMonths: number | null, thisDate: string): Timeliness | null => {
  if (previousIntervalMonths == null) return null;
  const expected = addMonths(previousDate, previousIntervalMonths);
  const diffDays = (new Date(`${thisDate}T00:00:00Z`).getTime() - new Date(`${expected}T00:00:00Z`).getTime()) / 86_400_000;
  if (diffDays < -30) return 'early';
  if (diffDays > 30) return 'late';
  return 'on_time';
};

/** The three depth buckets the history columns show: exactly 4, exactly 5, 6 or more. */
const depthBuckets = (exam: PerioHistoryExam) => {
  let at4 = 0;
  let at5 = 0;
  let ge6 = 0;
  for (const tooth of exam.teeth) {
    if (tooth.skipped) continue;
    for (const pd of tooth.sites.pd) {
      if (pd == null) continue;
      if (pd === 4) at4 += 1;
      else if (pd === 5) at5 += 1;
      else if (pd >= 6) ge6 += 1;
    }
  }
  return { at4, at5, ge6 };
};

const TIMELINESS_VARIANT: Record<Timeliness, 'success' | 'warning' | 'danger'> = { on_time: 'success', early: 'warning', late: 'danger' };

/** 021 US12 (FR-083, contracts/ui.md §8): per-exam columns, the heatmap and the time-lapse player. */
export default function PerioHistory() {
  const { patientId = '' } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [labelMode] = useToothLabelMode();
  const [exams, setExams] = useState<PerioHistoryExam[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const arabic = i18n.language.startsWith('ar');
  const [params] = useSearchParams();
  const stripPatient = useStripPatient(patientId || null);
  const back = backLink(params.get('from'), patientId, { tab: 'perio' });

  useEffect(() => {
    perioApi
      .history(patientId)
      .then((rows) => {
        setExams(rows);
        setActiveIndex(Math.max(rows.length - 1, 0));
      })
      .catch((err: unknown) => {
        setExams([]);
        setError(isApiError(err) ? err.message : t('errors.unexpected'));
      });
  }, [patientId, t]);

  useEffect(() => {
    if (!playing || !exams || exams.length === 0) return undefined;
    timer.current = setInterval(() => {
      setActiveIndex((i) => {
        const next = i + 1;
        if (next < exams.length) return next;
        if (loop) return 0;
        setPlaying(false);
        return i;
      });
    }, TIMELAPSE_MS);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [playing, loop, exams]);

  const dateText = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString(arabic ? 'ar-SA' : 'en-GB');

  const timeliness = useMemo(() => {
    if (!exams) return [];
    return exams.map((exam, i) => (i === 0 ? null : timelinessOf(exams[i - 1].exam_date, exams[i - 1].assessment?.recall_interval_months ?? null, exam.exam_date)));
  }, [exams]);

  const header = (
    <>
      <PageHeader
        icon={<History />}
        title={t('perio.history.title')}
        actions={
          <Button variant="ghost" onClick={() => navigate(back.to)}>
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
            {t('perio.exam.back')}
          </Button>
        }
      />
      {stripPatient && <PatientStrip patient={stripPatient} hubTab="perio" className="rounded-md border border-border bg-surface px-ds-4" />}
    </>
  );

  if (exams === null) {
    return (
      <div className="space-y-ds-4">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton variant="block" />
      </div>
    );
  }

  if (exams.length === 0) {
    return (
      <div className="space-y-ds-5">
        {header}
        {error && <Alert variant="error">{error}</Alert>}
        <EmptyState icon={<History />} title={t('perio.history.empty')} />
      </div>
    );
  }

  return (
    <div className="space-y-ds-5">
      {header}
      {error && <Alert variant="error" onDismiss={() => setError(null)}>{error}</Alert>}

      <Card title={t('perio.history.columns')}>
        <div dir="ltr" className="overflow-x-auto">
          <table role="table" aria-label={t('perio.history.columns')} className="w-full border-collapse text-sm" data-testid="perio-history-columns">
            <thead>
              <tr>
                <th className="p-ds-2 text-start text-text-secondary" />
                {exams.map((exam, i) => (
                  <th key={exam.id} className="p-ds-2 text-center font-medium text-text">
                    <Button
                      variant="ghost"
                      size="sm"
                      data-column={i}
                      onClick={() => setActiveIndex(i)}
                      className={activeIndex === i ? 'text-accent underline' : undefined}
                    >
                      {dateText(exam.exam_date)}
                    </Button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <Row label={t('perio.history.row.type')} cells={exams.map((e) => (e.exam_type === 'custom' && e.exam_type_label ? e.exam_type_label : t(`perio.exam_type.${e.exam_type}`)))} />
              <Row label={t('perio.history.row.bop')} cells={exams.map((e) => (e.summary?.bop_pct == null ? '—' : `${e.summary.bop_pct.toFixed(1)}%`))} />
              <Row label={t('perio.history.row.sites4')} cells={exams.map((e) => String(depthBuckets(e).at4))} />
              <Row label={t('perio.history.row.sites5')} cells={exams.map((e) => String(depthBuckets(e).at5))} />
              <Row label={t('perio.history.row.sites6')} cells={exams.map((e) => String(depthBuckets(e).ge6))} />
              <Row label={t('perio.history.row.plaque')} cells={exams.map((e) => (e.summary?.plaque_pct == null ? '—' : `${e.summary.plaque_pct.toFixed(1)}%`))} />
              <Row label={t('perio.history.row.mean_pd')} cells={exams.map((e) => (e.summary?.mean_pd == null ? '—' : e.summary.mean_pd.toFixed(1)))} />
              <Row label={t('perio.history.row.mean_cal')} cells={exams.map((e) => (e.summary?.mean_cal == null ? '—' : e.summary.mean_cal.toFixed(1)))} />
              <Row label={t('perio.history.row.stage')} cells={exams.map((e) => (e.assessment?.stage ? t(`perio.assessment.stage_${e.assessment.stage}`) : '—'))} />
              <Row label={t('perio.history.row.grade')} cells={exams.map((e) => (e.assessment?.grade ? t(`perio.assessment.grade_${e.assessment.grade}`) : '—'))} />
              <tr>
                <td className="p-ds-2 text-text-secondary">{t('perio.history.row.recall')}</td>
                {exams.map((_, i) => (
                  <td key={exams[i].id} className="p-ds-2 text-center">
                    {timeliness[i] ? <Badge variant={TIMELINESS_VARIANT[timeliness[i] as Timeliness]}>{t(`perio.history.timeliness.${timeliness[i]}`)}</Badge> : '—'}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <Card
        title={t('perio.history.heatmap')}
        actions={
          <div className="flex items-center gap-ds-2">
            <Button variant="ghost" size="sm" data-testid="perio-timelapse-toggle" onClick={() => setPlaying((p) => !p)}>
              {playing ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
              {playing ? t('perio.history.pause') : t('perio.history.play')}
            </Button>
            <Button variant={loop ? 'secondary' : 'ghost'} size="sm" data-testid="perio-timelapse-loop" onClick={() => setLoop((l) => !l)}>
              <Repeat className="h-4 w-4" aria-hidden="true" />
              {t('perio.history.loop')}
            </Button>
            <span className="text-sm text-text-secondary" data-testid="perio-timelapse-caption">
              {dateText(exams[activeIndex].exam_date)}
            </span>
          </div>
        }
      >
        <PerioHeatmap exams={exams} labelMode={labelMode} activeIndex={activeIndex} onSelect={setActiveIndex} />
      </Card>
    </div>
  );
}

function Row({ label, cells }: { label: string; cells: string[] }) {
  return (
    <tr>
      <td className="p-ds-2 text-text-secondary">{label}</td>
      {cells.map((cell, i) => (
        <td key={i} className="p-ds-2 text-center tabular-nums">
          {cell}
        </td>
      ))}
    </tr>
  );
}
