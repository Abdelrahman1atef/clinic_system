import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import { isApiError } from '../../api/client';
import { visitDocumentsApi, type DetailedReport, type DetailedReportAttachment } from '../../api/visit-documents';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { Alert, Badge, Checkbox, Button, Modal, Skeleton, useToast } from '../ui';
import { toothLabelOf } from '../dental/teeth';
import { dateLocale } from '../../utils/date';
import { printDetailedReport } from './print';
import { MAX_IMAGES } from './visitDocuments';

export interface DetailedReportDialogProps {
  open: boolean;
  encounterId: string;
  patientId: string;
  onClose: () => void;
}

/** The sections the print will hold - the ones the printer may read and that have something in them (a section left out for lack of a grant is not mentioned). */
const sectionsOf = (report: DetailedReport): { key: string; count?: number }[] => {
  const sections: { key: string; count?: number }[] = [{ key: 'visit' }];
  if (report.complaint?.trim() || report.clinical_notes?.trim() || report.examination_notes?.trim()) sections.push({ key: 'notes' });
  if (report.diagnoses.length > 0) sections.push({ key: 'diagnoses', count: report.diagnoses.length });
  if (report.procedures.length > 0) sections.push({ key: 'procedures', count: report.procedures.length });
  if (report.prescriptions && report.prescriptions.length > 0) sections.push({ key: 'prescriptions', count: report.prescriptions.length });
  if (report.intake) sections.push({ key: 'intake' });
  if (report.follow_up.needed || report.follow_up.date) sections.push({ key: 'follow_up' });
  return sections;
};

/**
 * v1.63.14 (MVP §29 VD10): the detailed doctor's report - printed from the live visit, nothing recorded. The dialog says which sections will print and lists the visit's attachments:
 * a JPEG or PNG under 5 MB can be ticked to be embedded (at most 10), every other file is listed by name and date only. *Print* sends the ticked ids.
 */
export function DetailedReportDialog({ open, encounterId, patientId, onClose }: DetailedReportDialogProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [labelMode] = useToothLabelMode();
  const [report, setReport] = useState<DetailedReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setReport(null);
    setError(null);
    setTicked([]);
    visitDocumentsApi
      .detailedReport(encounterId)
      .then((data) => live && setReport(data))
      .catch((err: unknown) => live && setError(isApiError(err) ? err.message : t('errors.unexpected')));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, encounterId]);

  const toggle = (id: string) => setTicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= MAX_IMAGES ? prev : [...prev, id]));

  const print = async () => {
    if (!report) return;
    setPrinting(true);
    try {
      // The ticked images in the list's order.
      const ids = (report.attachments ?? []).filter((a) => ticked.includes(a.id)).map((a) => a.id);
      await printDetailedReport(report, patientId, ids);
    } catch {
      toast.show({ variant: 'error', message: t('reports.menu.error') });
    } finally {
      setPrinting(false);
    }
  };

  const dateOf = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language));
  const detail = (a: DetailedReportAttachment) =>
    [dateOf(a.created_at), a.tooth_numbers.length > 0 ? a.tooth_numbers.map((n) => toothLabelOf(n, labelMode)).join(', ') : null].filter(Boolean).join(' · ');
  const nameOf = (a: DetailedReportAttachment) => a.title?.trim() || a.file_name;
  const attachments = report?.attachments ?? null;
  const full = ticked.length >= MAX_IMAGES;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={t('visitDocuments.detailed.title')}
      footer={
        <>
          {report && (
            <Button isLoading={printing} onClick={() => void print()}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              {t('visitDocuments.detailed.print')}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        {!report && !error && (
          <div>
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton variant="block" />
          </div>
        )}
        {error && <Alert variant="error">{error}</Alert>}
        {report && (
          <>
            <section aria-label={t('visitDocuments.detailed.sections')} data-testid="detailed-sections">
              <h3 className="mb-ds-2 text-md font-semibold text-text">{t('visitDocuments.detailed.sections')}</h3>
              <ul className="flex flex-wrap gap-ds-2">
                {sectionsOf(report).map((s) => (
                  <li key={s.key}>
                    <Badge variant="secondary">{s.count === undefined ? t(`visitDocuments.detailed.section.${s.key}`) : t('visitDocuments.detailed.section_count', { name: t(`visitDocuments.detailed.section.${s.key}`), n: s.count })}</Badge>
                  </li>
                ))}
              </ul>
              <p className="mt-ds-2 text-sm text-text-secondary">{t('visitDocuments.detailed.no_money')}</p>
            </section>

            {attachments && (
              <section aria-label={t('visitDocuments.detailed.attachments')} data-testid="detailed-attachments">
                <h3 className="mb-ds-1 text-md font-semibold text-text">{t('visitDocuments.detailed.attachments')}</h3>
                {attachments.length === 0 ? (
                  <p className="text-sm text-text-secondary">{t('visitDocuments.detailed.no_attachments')}</p>
                ) : (
                  <>
                    <p className="mb-ds-2 text-sm text-text-secondary">{t('visitDocuments.detailed.images_hint', { max: MAX_IMAGES })}</p>
                    <ul className="space-y-ds-2">
                      {attachments.map((a) => {
                        const isTicked = ticked.includes(a.id);
                        return (
                          <li key={a.id} className="flex flex-wrap items-start gap-ds-2" data-testid="detailed-attachment" data-embeddable={a.embeddable ? 'true' : 'false'}>
                            {a.embeddable ? (
                              <Checkbox
                                name={`detailed-attachment-${a.id}`}
                                checked={isTicked}
                                disabled={!isTicked && full}
                                onChange={() => toggle(a.id)}
                                label={nameOf(a)}
                                hint={!isTicked && full ? t('visitDocuments.detailed.limit_reached', { max: MAX_IMAGES }) : detail(a)}
                              />
                            ) : (
                              <div className="min-w-0">
                                <p className="text-md text-text">{nameOf(a)}</p>
                                <p className="text-sm text-text-secondary">
                                  {t('visitDocuments.detailed.by_name_only')} · {a.file_name} · {detail(a)}
                                </p>
                              </div>
                            )}
                            {a.is_private && <Badge variant="warning">{t('visitDocuments.detailed.private')}</Badge>}
                          </li>
                        );
                      })}
                    </ul>
                    <p className="mt-ds-2 text-sm text-text-secondary" aria-live="polite">
                      {t('visitDocuments.detailed.ticked', { current: ticked.length, max: MAX_IMAGES })}
                    </p>
                  </>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

export default DetailedReportDialog;
