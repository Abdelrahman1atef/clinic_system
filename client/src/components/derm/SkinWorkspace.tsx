import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { dermApi, type Biopsy, type Skin } from '../../api/derm';
import { recordReportEvent } from '../../api/report-events';
import { isApiError } from '../../api/client';
import { fetchFile } from '../../api/documents';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { loadOrganizationHeader, printPdf } from '../billing/reportHeaders';
import { ReportMenu } from '../reports/ReportMenu';
import { NotInPlanNotice } from '../plan/NotInPlanNotice';
import type { ReportPatientHeader } from '../../reports/builders';
import { svgToPngBlob } from '../../utils/svgImage';
import { exportErrorMessage } from '../../utils/exportError';
import { Alert, Badge, Button, Skeleton, useToast } from '../ui';
import { BodyMap, type PlacedLesion } from './BodyMap';
import { LesionDialog } from './LesionDialog';
import { LesionList } from './LesionList';
import { LesionPanel } from './LesionPanel';
import { PhotoConsentCard } from './PhotoConsent';
import { VIEW_HEIGHT, VIEW_WIDTH } from './bodySites';

export interface SkinWorkspaceProps {
  patient: ReportPatientHeader;
  /** Set inside a visit: new lesions, observations and photographs are linked to it. */
  encounterId?: string | null;
  /** A lesion to open first (e.g. from an alert's link). */
  initialLesionId?: string | null;
  /** The patient's skin changed — e.g. the hub refreshes its header chip. */
  onChanged?: () => void;
}

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/**
 * 038 (MVP v1.34 §27, US1–US5): the patient's skin record — the body map, the lesion list, the chosen lesion's panel,
 * the photo consent and the prints. Used by the hub's *Skin* tab and the visit's *Skin* step.
 */
export function SkinWorkspace({ patient, encounterId, initialLesionId, onChanged }: SkinWorkspaceProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can } = usePermissions();
  const toast = useToast();
  const [skin, setSkin] = useState<Skin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(initialLesionId ?? null);
  const [placed, setPlaced] = useState<PlacedLesion | null>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const canWrite = can('derm_chart', 'write');
  const canObserve = can('derm_chart', 'observe');
  const canUpload = canObserve && can('documents', 'upload');
  const rtl = i18n.language === 'ar';

  const load = useCallback(async () => {
    try {
      setSkin(await dermApi.skin(patient.id));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [patient.id, t]);

  useEffect(() => {
    void load();
  }, [load]);

  /** After a change: the record again, and whoever shows a summary of it. */
  const reload = () => {
    void load();
    onChanged?.();
  };

  const mapImages = async (): Promise<string[]> => {
    const svgs = Array.from(mapRef.current?.querySelectorAll<SVGSVGElement>('svg[role="img"]') ?? []);
    return Promise.all(svgs.map(async (svg) => toDataUrl(await svgToPngBlob(svg, { width: VIEW_WIDTH, height: VIEW_HEIGHT }))));
  };

  const buildSummary = async () => {
    const lesions = skin?.lesions ?? [];
    const details = await Promise.all(lesions.map((l) => dermApi.lesion(l.id)));
    const biopsies: Record<string, Biopsy[]> = Object.fromEntries(details.map((d) => [d.id, d.biopsies]));
    // The newest photograph of each active lesion goes on the print.
    const chosen = details.filter((d) => d.status === 'active' && d.photos.length > 0).map((d) => ({ lesion: d, photo: d.photos[d.photos.length - 1] }));
    const photos = await Promise.all(
      chosen.map(async ({ lesion, photo }) => ({
        src: await toDataUrl(await fetchFile(photo.document_id, { inline: true })),
        caption: `#${lesion.number} · ${photo.observed_on ?? photo.created_at.slice(0, 10)}`,
      })),
    );
    const [{ buildSkinSummaryBlob }, organization, images] = await Promise.all([import('../../reports/SkinSummaryReport'), loadOrganizationHeader(user?.organization, t('reports.tax_number')), mapImages()]);
    return buildSkinSummaryBlob({ patient, organization, lesions, biopsies, mapImages: images, photos, rtl, t });
  };

  const buildConsentForm = async () => {
    const [{ buildPhotoConsentBlob }, organization] = await Promise.all([import('../../reports/PhotoConsentReport'), loadOrganizationHeader(user?.organization, t('reports.tax_number'))]);
    return buildPhotoConsentBlob({ patient, organization, rtl, t });
  };

  /** 062 (FR-051, FR-052): the blank consent form's print — the event first (never blocking it), a failure says so. */
  const printConsentForm = async () => {
    void recordReportEvent({ kind: 'photo_consent', patient_id: patient.id, subject_id: skin?.consent?.id, format: 'pdf' }).catch(() => undefined);
    try {
      await printPdf(buildConsentForm);
    } catch (err) {
      toast.show({ variant: 'error', message: exportErrorMessage(err, t) });
    }
  };

  if (error && !skin) return <Alert variant="error">{error}</Alert>;
  if (!skin) return <Skeleton className="h-96 w-full" />;

  return (
    <div className="space-y-ds-4">
      <NotInPlanNotice module="derm.chart" />
      <div className="flex flex-wrap items-center gap-ds-2">
        <Badge variant="primary">{t('derm.counts.active', { count: skin.counts.active })}</Badge>
        {skin.counts.flagged > 0 && <Badge variant="danger">{t('derm.counts.flagged', { count: skin.counts.flagged })}</Badge>}
        {skin.counts.resolved > 0 && <Badge variant="neutral">{t('derm.counts.resolved', { count: skin.counts.resolved })}</Badge>}
        <span className="ms-auto flex flex-wrap gap-ds-2">
          <ReportMenu label={t('derm.report.print_summary')} kind="skin_summary" patientId={patient.id} fileName={`skin-${patient.patient_number}.pdf`} buildPdfBlob={buildSummary} />
        </span>
      </div>
      {canWrite && <p className="text-sm text-text-secondary">{t('derm.map.place_hint')}</p>}
      <div className="grid grid-cols-1 gap-ds-4 xl:grid-cols-2">
        <div ref={mapRef}>
          <BodyMap lesions={skin.lesions} selectedId={selected} onSelectLesion={setSelected} onPlace={canWrite ? setPlaced : undefined} />
        </div>
        <div className="space-y-ds-4">
          <LesionList lesions={skin.lesions} selectedId={selected} onSelect={setSelected} />
          {selected && skin.lesions.some((l) => l.id === selected) && (
            <LesionPanel
              key={selected}
              lesionId={selected}
              patientId={patient.id}
              consent={skin.consent}
              encounterId={encounterId}
              canWrite={canWrite}
              canObserve={canObserve}
              canUpload={canUpload}
              onChanged={reload}
            />
          )}
          <PhotoConsentCard
            patientId={patient.id}
            consent={skin.consent}
            canRecord={canObserve}
            onChanged={reload}
            onPrintForm={() => void printConsentForm()}
          />
          {selected && (
            <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>
              {t('derm.panel.close')}
            </Button>
          )}
        </div>
      </div>
      {placed && (
        <LesionDialog
          patientId={patient.id}
          placed={placed}
          encounterId={encounterId}
          onClose={() => setPlaced(null)}
          onSaved={(lesion) => {
            setPlaced(null);
            setSelected(lesion.id);
            toast.show({ variant: 'success', message: t('derm.lesion.saved_number', { number: lesion.number }) });
            reload();
          }}
        />
      )}
    </div>
  );
}

export default SkinWorkspace;
