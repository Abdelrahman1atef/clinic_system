import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import * as perioApi from '../api/perio';
import * as researchApi from '../api/research';
import { isApiError } from '../api/client';
import { useEntitlements } from '../hooks/useEntitlements';
import { PatientStrip } from '../components/patients/PatientStrip';
import { useStripPatient } from '../components/patients/stripPatient';
import { Alert, Button, Card, LIGHT_ISLAND, PageHeader, Select, Skeleton, StatCard, StatsGrid, lightIslandClassName } from '../components/ui';

/** `three` is a separate lazy chunk — never pulled into the main bundle (research R26). */
const Perio3DView = lazy(() => import('../components/perio/Perio3DView'));

const MEASURES = ['probing_depth', 'gingival_margin', 'attachment_level'] as const;

/** 021 US15 (FR-093-095, research R26) — surface areas, examiner calibration and the change statistics between two completed exams. */
export default function PerioResearch() {
  const { patientId = '' } = useParams();
  const { t } = useTranslation();
  const { hasFeature } = useEntitlements();
  const navigate = useNavigate();
  const stripPatient = useStripPatient(patientId || null);

  const [rows, setRows] = useState<perioApi.PerioExamRow[]>([]);
  const [examA, setExamA] = useState('');
  const [examB, setExamB] = useState('');
  const [surface, setSurface] = useState<researchApi.SurfaceAreas | null>(null);
  const [calibration, setCalibration] = useState<researchApi.Calibration | null>(null);
  const [examADetail, setExamADetail] = useState<perioApi.PerioExamDetail | null>(null);
  const [show3d, setShow3d] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    perioApi
      .list(patientId)
      .then((items) => {
        const completed = items.filter((r) => r.status === 'completed');
        setRows(completed);
        setExamA((a) => a || completed[0]?.id || '');
        setExamB((b) => b || completed[1]?.id || '');
      })
      .catch(() => setRows([]));
  }, [patientId]);

  useEffect(() => {
    if (examA) researchApi.surfaceAreas(examA).then(setSurface).catch(() => setSurface(null));
  }, [examA]);

  useEffect(() => {
    setShow3d(false);
    setExamADetail(null);
  }, [examA]);

  useEffect(() => {
    if (!examA || !examB || examA === examB) {
      setCalibration(null);
      return;
    }
    setError(null);
    researchApi
      .calibration(examA, examB)
      .then(setCalibration)
      .catch((err: unknown) => {
        setCalibration(null);
        setError(isApiError(err) ? err.message : null);
      });
  }, [examA, examB]);

  const examOptions = useMemo(() => rows.map((r) => ({ value: r.id, label: r.exam_date })), [rows]);

  const blandAltmanPlots = useMemo(() => {
    if (!calibration) return null;
    return MEASURES.map((measure) => {
      const ba = calibration.measures[measure]?.bland_altman;
      if (!ba) return null;
      return { measure, ba };
    }).filter((x): x is { measure: (typeof MEASURES)[number]; ba: researchApi.BlandAltman } => x !== null);
  }, [calibration]);

  return (
    <div className="space-y-ds-5">
      <PageHeader
        title={t('perio.research.title')}
        actions={
          <Button variant="ghost" size="sm" onClick={() => navigate(`/patients/${patientId}?tab=perio`)}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t('perio.exam.back')}
          </Button>
        }
      />
      {stripPatient && <PatientStrip patient={stripPatient} />}
      {error && <Alert variant="error">{error}</Alert>}

      <Card>
        <div className="flex flex-wrap gap-ds-3">
          <Select name="exam_a" aria-label={t('perio.research.exam_a')} value={examA} onChange={(e) => setExamA(e.target.value)} options={examOptions} />
          <Select name="exam_b" aria-label={t('perio.research.exam_b')} value={examB} onChange={(e) => setExamB(e.target.value)} options={examOptions} />
        </div>
      </Card>

      {surface && (
        <Card>
          <h2 className="text-lg font-semibold mb-ds-3">{t('perio.research.surface_areas')}</h2>
          <StatsGrid>
            <StatCard label={t('perio.research.total')} value={`${surface.total_cm2.toFixed(2)} cm²`} />
            <StatCard label={t('perio.research.lost')} value={`${surface.lost_percent.toFixed(1)}%`} />
            <StatCard label={t('perio.research.inflamed')} value={`${surface.inflamed_percent.toFixed(1)}%`} />
          </StatsGrid>
          {hasFeature('dental.perio.3d') && (
          <div className="mt-ds-3">
            {!show3d ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setShow3d(true);
                  if (!examADetail) perioApi.get(examA).then(setExamADetail).catch(() => setExamADetail(null));
                }}
              >
                {t('perio.research.model_3d')}
              </Button>
            ) : (
              <Suspense fallback={<Skeleton className="h-80" />}>
                {examADetail && <Perio3DView exam={examADetail} />}
              </Suspense>
            )}
          </div>
          )}
        </Card>
      )}

      {calibration && (
        <Card>
          <h2 className="text-lg font-semibold mb-ds-3">{t('perio.research.calibration')}</h2>
          {calibration.warning && <Alert variant="warning">{t('perio.research.warning_far_apart')}</Alert>}
          <table data-testid="calibration-table" className="w-full text-sm">
            <thead>
              <tr>
                <th scope="col" className="w-10 text-start">#</th>
                <th className="text-start">{t('perio.research.measure')}</th>
                <th className="text-start">{t('perio.research.icc')}</th>
                <th className="text-start">{t('perio.research.bias')}</th>
                <th className="text-start">{t('perio.research.limits_of_agreement')}</th>
              </tr>
            </thead>
            <tbody>
              {MEASURES.map((measure, index) => {
                const row = calibration.measures[measure];
                return (
                  <tr key={measure}>
                    <td className="tabular-nums">{index + 1}</td>
                    <td>{t(`perio.research.measure.${measure}`)}</td>
                    <td>{row?.icc != null ? row.icc.toFixed(2) : '—'}</td>
                    <td>{row?.bland_altman ? row.bland_altman.bias.toFixed(2) : '—'}</td>
                    <td>{row?.bland_altman ? `${row.bland_altman.lower_limit.toFixed(2)} .. ${row.bland_altman.upper_limit.toFixed(2)}` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {blandAltmanPlots?.map(({ measure, ba }) => (
            <svg
              key={measure}
              {...LIGHT_ISLAND}
              className={lightIslandClassName}
              role="img"
              aria-label={t('perio.research.bland_altman_plot')}
              data-testid={`bland-altman-${measure}`}
              viewBox="0 0 240 160"
              width={240}
              height={160}
            >
              <line x1={0} y1={80} x2={240} y2={80} className="stroke-border" />
              <line x1={80 - ba.bias} y1={80 - (ba.bias / 10) * 60} x2={160} y2={80 - (ba.bias / 10) * 60} className="stroke-primary" />
            </svg>
          ))}
        </Card>
      )}

      {!rows.length && <Skeleton className="h-24" />}
    </div>
  );
}
