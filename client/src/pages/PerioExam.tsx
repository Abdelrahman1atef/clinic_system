import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, CheckCircle2, GitCompare, QrCode, RotateCcw, Stethoscope, Trash2 } from 'lucide-react';
import * as perioApi from '../api/perio';
import * as providersApi from '../api/providers';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { useToothLabelMode } from '../hooks/useToothLabelMode';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { PerioEntryGrid } from '../components/perio/PerioEntryGrid';
import { PerioOcclusalOverview } from '../components/perio/PerioOcclusalOverview';
import { PerioGraph, type GraphHighlight } from '../components/perio/PerioGraph';
import { usePreference, setPreference } from '../preferences/store';
import { summarize } from '../components/perio/metrics';
import { PerioSummary } from '../components/perio/PerioSummary';
import { PerioAssessmentCard } from '../components/perio/PerioAssessmentCard';
import { ToothHistoryDrawer } from '../components/patients/ToothHistoryDrawer';
import { PatientStrip } from '../components/patients/PatientStrip';
import { useStripPatient } from '../components/patients/stripPatient';
import { backLink, withFrom } from '../components/patients/backLink';
import { ImageMenu } from '../components/reports/ImageMenu';
import { ReportMenu } from '../components/reports/ReportMenu';
import { ExportMenu } from '../components/exchange/ExportMenu';
import { QrExportModal } from '../components/exchange/QrExportModal';
import { perioReadingLines, stagingLines, recallLines, targetLines, type PerioReportSource, type StabilityReportSource } from '../reports/builders';
import { printLabelMode, type LabelMode } from '../components/dental/teeth';
import type { StripPatient } from '../components/patients/stripPatient';
import { saveBlob } from '../utils/download';
import { exportErrorMessage } from '../utils/exportError';
import { recordReportEvent } from '../api/report-events';
import {
  Alert, Badge, Button, Card, Chip, EmptyState, Input, Modal, PageHeader, SegmentedControl, Select, Skeleton, Toggle, useToast,
} from '../components/ui';
import { SuggestedTextarea } from '../components/text-suggestions/SuggestedTextarea';
import { dateLocale } from '../utils/date';

const GRAPH_HIGHLIGHTS: GraphHighlight[] = ['plaque', 'bleeding', 'five', 'six'];

type GridView = 'grid' | 'overview';

type Confirm = 'complete' | 'reopen' | 'delete' | null;

/** 021 US13 (T123): the figures PerioSummary already shows, as report lines. */
const summaryLines = (summary: import('../api/perio').PerioSummaryFigures | null, t: (key: string) => string): import('../reports/builders').ReportLine[] => {
  if (!summary) return [];
  const lines: import('../reports/builders').ReportLine[] = [];
  if (summary.bop_pct !== null) lines.push({ label: t('perio.summary.bop'), value: `${summary.bop_pct}%` });
  if (summary.mean_pd !== null) lines.push({ label: t('perio.summary.mean_pd'), value: `${summary.mean_pd}` });
  if (summary.mean_cal !== null) lines.push({ label: t('perio.summary.mean_cal'), value: `${summary.mean_cal}` });
  lines.push({ label: t('perio.summary.sites_ge4'), value: `${summary.sites_ge4}` });
  lines.push({ label: t('perio.summary.sites_ge6'), value: `${summary.sites_ge6}` });
  return lines;
};

const perioReportSource = (
  exam: import('../api/perio').PerioExamDetail,
  patient: StripPatient,
  assessment: perioApi.PerioAssessment | null,
  labelMode: LabelMode,
  t: (key: string, options?: Record<string, unknown>) => string
): PerioReportSource => ({
  patient,
  // Audit 2026-10-25 CLN-02/CLN-06: readings in the reader's notation (Palmer prints as FDI), and the report says which.
  notation: t('reports.tooth_notation', { notation: t(`dental.label_mode.${printLabelMode(labelMode)}`) }),
  readings: perioReadingLines(exam.teeth, labelMode),
  summary: summaryLines(exam.summary, t),
  staging: stagingLines(assessment, t),
  recall: recallLines(assessment, t),
});

const stabilityReportSource = (
  patient: StripPatient,
  summary: import('../api/perio').PerioSummaryFigures | null,
  assessment: perioApi.PerioAssessment | null,
  t: (key: string) => string
): StabilityReportSource => ({
  patient,
  staging: stagingLines(assessment, t),
  targets: targetLines(summary, t),
});

/** Spec §10 (v1.12) / 019 contracts/ui.md §4: one periodontal exam — header, entry grid, graph and summary. */
export default function PerioExam() {
  const { patientId = '', examId = '' } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // 021 FR-031: the patient strip (name, age, gender, alerts) — the page works without it.
  const stripPatient = useStripPatient(patientId || null);
  const { can } = usePermissions();
  const { show } = useToast();
  const [labelMode] = useToothLabelMode();
  // 021 US10 (FR-068, R20): a quick recall view alongside the entry grid.
  const [gridView, setGridView] = useState<GridView>('grid');
  // 021 US12 (FR-079, FR-082): the graph's per-user mirror and the highlight Chips (Plaque, Bleeding, 5 mm, ≥ 6 mm).
  const mirror = usePreference('perio_graph_mirror');
  const [graphHighlights, setGraphHighlights] = useState<GraphHighlight[]>([]);
  const toggleHighlight = (value: GraphHighlight) =>
    setGraphHighlights((prev) => (prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]));
  // 021 US13 (T122): the graph's own `<svg>`, exported to PNG/SVG with no mirroring regardless of `mirror`.
  const graphRef = useRef<HTMLDivElement>(null);
  const form = useFieldErrors();

  const [exam, setExam] = useState<perioApi.PerioExamDetail | null>(null);
  const [previous, setPrevious] = useState<perioApi.PerioExamDetail | null>(null);
  const [previousCompleted, setPreviousCompleted] = useState<perioApi.PerioExamRow | null>(null);
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [header, setHeader] = useState<{
    exam_date: string; examiner_id: string; notes: string; exam_type: perioApi.PerioExamType; exam_type_label: string;
  }>({ exam_date: '', examiner_id: '', notes: '', exam_type: 'initial', exam_type_label: '' });
  const [savingHeader, setSavingHeader] = useState(false);
  // 021 US2: the tooth whose history is open (from a tooth header of the grid, or H on a cell).
  const [historyTooth, setHistoryTooth] = useState<number | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const pending = useRef(new Set<Promise<unknown>>());

  const canWrite = can('perio_chart', 'write');
  const arabic = i18n.language.startsWith('ar');
  const nameOf = (person: { name: string; name_ar: string | null }) => (arabic && person.name_ar ? person.name_ar : person.name);

  const syncHeader = (detail: perioApi.PerioExamDetail) =>
    setHeader({
      exam_date: detail.exam_date, examiner_id: detail.examiner_id, notes: detail.notes ?? '',
      exam_type: detail.exam_type, exam_type_label: detail.exam_type_label ?? '',
    });

  const load = useCallback(async () => {
    setError(null);
    try {
      const detail = await perioApi.get(examId);
      setExam(detail);
      syncHeader(detail);
      // The latest completed exam before this one gives the faint reference depths and the Compare shortcut.
      const rows = await perioApi.list(detail.patient_id).catch(() => [] as perioApi.PerioExamRow[]);
      const earlier = rows
        .filter((row) => row.status === 'completed' && row.id !== detail.id && row.exam_date <= detail.exam_date)
        .sort((a, b) => (b.exam_date + (b.completed_at ?? '')).localeCompare(a.exam_date + (a.completed_at ?? '')))[0];
      setPreviousCompleted(earlier ?? null);
      setPrevious(earlier && detail.status === 'draft' ? await perioApi.get(earlier.id).catch(() => null) : null);
    } catch (err) {
      setExam(null);
      setError(isApiError(err) && err.status !== 404 ? err.message : null);
    } finally {
      setLoading(false);
    }
  }, [examId]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  useEffect(() => {
    if (!canWrite) return;
    providersApi.list().then(setProviders).catch(() => setProviders([]));
  }, [canWrite]);

  const saveTooth = useCallback(
    (toothNumber: number, body: perioApi.SaveToothBody) => {
      const promise = perioApi.saveTooth(examId, toothNumber, body);
      // The graph and the live summary follow every saved tooth (no reload needed).
      promise.then(
        ({ tooth }) =>
          setExam((current) => {
            if (!current) return current;
            const teeth = current.teeth.map((existing) => (existing.tooth_number === tooth.tooth_number ? tooth : existing));
            return current.status === 'draft' ? { ...current, teeth, summary: { ...summarize(teeth), live: true } } : { ...current, teeth };
          }),
        () => undefined
      );
      pending.current.add(promise);
      const done = () => pending.current.delete(promise);
      promise.then(done, done);
      return promise;
    },
    [examId]
  );

  // 021 US10 (FR-067, R21): the grid asks for these only when there is a previous completed exam to copy from.
  const copyLayers = useCallback(
    async (layers: perioApi.CopyLayer[]) => {
      const detail = await perioApi.copyLayers(examId, layers);
      setExam(detail);
      return detail;
    },
    [examId]
  );

  const undoCopy = useCallback(
    async (layers: perioApi.CopyLayer[]) => {
      const detail = await perioApi.undoCopy(examId, layers);
      setExam(detail);
      return detail;
    },
    [examId]
  );

  const saveHeader = async (e: FormEvent) => {
    e.preventDefault();
    setSavingHeader(true);
    form.reset();
    try {
      const detail = await perioApi.update(examId, {
        exam_date: header.exam_date, examiner_id: header.examiner_id, notes: header.notes || null,
        exam_type: header.exam_type, exam_type_label: header.exam_type === 'custom' ? header.exam_type_label || null : null,
      });
      setExam((current) => (current ? { ...current, ...detail, teeth: current.teeth } : detail));
      show({ variant: 'success', message: t('perio.exam.details_saved') });
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSavingHeader(false);
    }
  };

  const runAction = async () => {
    if (!confirm || !exam) return;
    setBusy(true);
    try {
      // Every tooth the grid is still saving must land before the exam is completed.
      await Promise.allSettled([...pending.current]);
      if (confirm === 'complete') await perioApi.complete(exam.id);
      else if (confirm === 'reopen') await perioApi.reopen(exam.id);
      else {
        await perioApi.remove(exam.id);
        navigate(`/patients/${patientId || exam.patient_id}?tab=perio`);
        return;
      }
      setConfirm(null);
      setLoading(true);
      await load();
    } catch (err) {
      setConfirm(null);
      show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-ds-4">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton variant="block" />
        <Skeleton variant="block" />
      </div>
    );
  }
  if (error) return <Alert variant="error">{error}</Alert>;
  if (!exam) return <EmptyState icon={<Stethoscope />} title={t('perio.exam.not_found')} />;

  const isDraft = exam.status === 'draft';
  // 021 FR-032: *Back to patient* returns to the hub tab the exam was opened from (Periodontal by default).
  const back = backLink(searchParams.get('from'), exam.patient_id, { tab: 'perio' });
  const compareTo = `/patients/${exam.patient_id}/perio/compare${!isDraft && previousCompleted ? `?a=${previousCompleted.id}&b=${exam.id}` : ''}`;
  const dateText = new Date(`${exam.exam_date}T00:00:00`).toLocaleDateString(dateLocale(i18n.language));
  const confirmText = confirm ? t(`perio.exam.${confirm}_confirm`) : '';
  const examTypeText = exam.exam_type === 'custom' && exam.exam_type_label ? exam.exam_type_label : t(`perio.exam_type.${exam.exam_type}`);
  const EXAM_TYPE_OPTIONS: readonly perioApi.PerioExamType[] = ['initial', 're_evaluation', 'maintenance', 'custom'];

  return (
    <div className="space-y-ds-5">
      <PageHeader
        icon={<Stethoscope />}
        title={t('perio.exam.title', { date: dateText })}
        subtitle={`${t('perio.exam.examiner')}: ${nameOf(exam.examiner)} · ${examTypeText}`}
        actions={
          <>
            <Badge variant={isDraft ? 'warning' : 'success'} size="lg" data-status={exam.status}>{t(`perio.exam.status.${exam.status}`)}</Badge>
            {exam.encounter_id && (
              <Button variant="ghost" onClick={() => navigate(withFrom(`/encounters/${exam.encounter_id}`, 'perio'))}>{t('perio.exam.open_visit')}</Button>
            )}
            {previousCompleted && (
              <Button variant="secondary" onClick={() => navigate(compareTo)}>
                <GitCompare className="h-4 w-4" aria-hidden="true" />
                {t('perio.exam.compare')}
              </Button>
            )}
            {canWrite && isDraft && (
              <Button onClick={() => setConfirm('complete')}>
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {t('perio.exam.complete')}
              </Button>
            )}
            {!isDraft && can('perio_chart', 'reopen') && (
              <Button variant="secondary" onClick={() => setConfirm('reopen')}>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                {t('perio.exam.reopen')}
              </Button>
            )}
            {canWrite && isDraft && !exam.was_completed && (
              <Button variant="danger" onClick={() => setConfirm('delete')}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {t('perio.exam.delete')}
              </Button>
            )}
            <Button variant="ghost" onClick={() => navigate(back.to)}>
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
              {back.kind === 'today' ? t('visit.back.today') : t('perio.exam.back')}
            </Button>
          </>
        }
      />

      {stripPatient && <PatientStrip patient={stripPatient} hubTab="perio" className="rounded-md border border-border bg-surface px-ds-4" />}

      {!isDraft && <Alert variant="info">{t('perio.exam.read_only')}</Alert>}

      {isDraft && canWrite ? (
        <Card>
          <form id="perio-header-form" onSubmit={saveHeader} noValidate className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            {form.banner && <Alert variant="error" className="md:col-span-2">{form.banner}</Alert>}
            <Input
              type="date"
              name="exam_date"
              dir="ltr"
              label={t('perio.exam.date')}
              value={header.exam_date}
              error={form.fieldErrors.exam_date}
              onChange={(e) => setHeader({ ...header, exam_date: e.target.value })}
            />
            <Select
              name="examiner_id"
              label={t('perio.exam.examiner')}
              value={header.examiner_id}
              error={form.fieldErrors.examiner_id}
              options={(providers.some((p) => p.id === exam.examiner_id) ? providers : [{ id: exam.examiner_id, first_name: exam.examiner.name, last_name: '', first_name_ar: exam.examiner.name_ar, last_name_ar: '' }, ...providers]).map((p) => ({
                value: p.id,
                label: (arabic && p.first_name_ar ? `${p.first_name_ar} ${p.last_name_ar ?? ''}` : `${p.first_name} ${p.last_name}`).trim(),
              }))}
              onChange={(e) => setHeader({ ...header, examiner_id: e.target.value })}
            />
            <Select
              name="exam_type"
              label={t('perio.exam_type.label')}
              value={header.exam_type}
              error={form.fieldErrors.exam_type}
              options={EXAM_TYPE_OPTIONS.map((value) => ({ value, label: t(`perio.exam_type.${value}`) }))}
              onChange={(e) => setHeader({ ...header, exam_type: e.target.value as perioApi.PerioExamType })}
            />
            {header.exam_type === 'custom' && (
              <Input
                name="exam_type_label"
                label={t('perio.exam_type.custom_label')}
                value={header.exam_type_label}
                error={form.fieldErrors.exam_type_label}
                onChange={(e) => setHeader({ ...header, exam_type_label: e.target.value })}
              />
            )}
            <SuggestedTextarea
              suggestions="perio_notes"
              name="notes"
              label={t('perio.exam.notes')}
              className="md:col-span-2"
              value={header.notes}
              error={form.fieldErrors.notes}
              onValueChange={(notes) => setHeader({ ...header, notes })}
            />
            <div className="md:col-span-2">
              <Button type="submit" variant="secondary" isLoading={savingHeader}>{t('perio.exam.save_details')}</Button>
            </div>
          </form>
        </Card>
      ) : (
        exam.notes && <Alert variant="info">{exam.notes}</Alert>
      )}

      <Card
        title={t('perio.grid.label')}
        actions={
          <SegmentedControl<GridView>
            name="perio-grid-view"
            aria-label={t('perio.overview.title')}
            options={[
              { value: 'grid', label: t('perio.grid.label') },
              { value: 'overview', label: t('perio.overview.title') },
            ]}
            value={gridView}
            onChange={(value) => value && setGridView(value)}
          />
        }
      >
        {gridView === 'overview' ? (
          <PerioOcclusalOverview exam={exam} labelMode={labelMode} />
        ) : (
          <PerioEntryGrid
            key={`${exam.id}-${exam.status}`}
            exam={exam}
            previous={previous}
            readOnly={!isDraft || !canWrite}
            labelMode={labelMode}
            onSaveTooth={saveTooth}
            onToothHistory={can('dental_chart', 'read') ? setHistoryTooth : undefined}
            onCopyLayers={isDraft && canWrite ? copyLayers : undefined}
            onUndoCopy={isDraft && canWrite ? undoCopy : undefined}
          />
        )}
        {gridView === 'grid' && previous && <p className="mt-ds-2 text-sm text-text-faint">{t('perio.exam.previous_note')}</p>}
      </Card>

      <ToothHistoryDrawer open={historyTooth !== null} patientId={exam.patient_id} toothNumber={historyTooth} onClose={() => setHistoryTooth(null)} />
      {qrOpen && <QrExportModal perioExamId={exam.id} onClose={() => setQrOpen(false)} />}

      <Card
        title={t('perio.exam.graph')}
        actions={
          <div className="flex flex-wrap items-center gap-ds-2">
            {GRAPH_HIGHLIGHTS.map((value) => (
              <Chip key={value} pressed={graphHighlights.includes(value)} onClick={() => toggleHighlight(value)}>
                {t(`perio.graph.highlight.${value}`)}
              </Chip>
            ))}
            <Toggle checked={mirror} onChange={(checked) => setPreference('perio_graph_mirror', checked)} label={t('perio.graph.mirror')} />
            {/* 021 US13 (T122/T123): download the graph as an image, or print/save the full exam report. */}
            <ImageMenu containerRef={graphRef} kind="perio_image" patientId={exam.patient_id} subjectId={exam.id} fileNamePrefix={`perio-graph-${exam.id}`} />
            {/* 021 US14: a QR code of this exam's anonymised readings, and the patient-level export menu. */}
            {(can('clinical_data', 'export') || can('clinical_data', 'export_anonymised')) && (
              <Button variant="secondary" size="sm" onClick={() => setQrOpen(true)}>
                <QrCode className="h-4 w-4" aria-hidden="true" />
                {t('exchange.qr.title')}
              </Button>
            )}
            <ExportMenu patientId={exam.patient_id} />
            {stripPatient && (
              <ReportMenu
                kind="perio_exam"
                patientId={exam.patient_id}
                subjectId={exam.id}
                encounterId={exam.encounter_id}
                fileName={`perio-exam-${exam.id}.pdf`}
                buildPdfBlob={async () => {
                  // @react-pdf/renderer is a lazy chunk — never imported from a statically-reachable module.
                  const [{ buildPerioReportBlob }, assessment] = await Promise.all([
                    import('../reports/PerioReport'),
                    perioApi.getAssessment(exam.id).catch(() => null),
                  ]);
                  return buildPerioReportBlob({ source: perioReportSource(exam, stripPatient, assessment, labelMode, t), can, rtl: i18n.language === 'ar', t });
                }}
              />
            )}
          </div>
        }
      >
        <div ref={graphRef}>
          <PerioGraph exam={exam} labelMode={labelMode} mirror={mirror} highlights={graphHighlights} />
        </div>
      </Card>

      <PerioSummary summary={exam.summary} />

      {exam.status === 'completed' && stripPatient && (
        <PerioAssessmentCard
          examId={exam.id}
          patientId={exam.patient_id}
          onStabilityReport={() =>
            // @react-pdf/renderer is a lazy chunk — never imported from a statically-reachable module.
            void Promise.all([import('../reports/StabilityReport'), perioApi.getAssessment(exam.id).catch(() => null)])
              .then(([{ buildStabilityReportBlob }, assessment]) =>
                buildStabilityReportBlob({ source: stabilityReportSource(stripPatient, exam.summary, assessment, t), can, rtl: i18n.language === 'ar', t })
              )
              .then((blob) => {
                void recordReportEvent({ kind: 'stability', patient_id: exam.patient_id, subject_id: exam.id, format: 'pdf' }).catch(() => undefined);
                saveBlob(blob, `stability-${exam.id}.pdf`);
              })
              .catch((err: unknown) => show({ variant: 'error', message: exportErrorMessage(err, t) }))
          }
        />
      )}

      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm ? t(`perio.exam.${confirm}`) : ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>{t('common.cancel')}</Button>
            <Button variant={confirm === 'delete' ? 'danger' : 'primary'} isLoading={busy} onClick={() => void runAction()}>
              {confirm ? t(`perio.exam.${confirm}`) : ''}
            </Button>
          </>
        }
      >
        <p>{confirmText}</p>
      </Modal>
    </div>
  );
}
