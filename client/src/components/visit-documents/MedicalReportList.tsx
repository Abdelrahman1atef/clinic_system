import { useTranslation } from 'react-i18next';
import { Ban, FileDown, Printer, RotateCcw } from 'lucide-react';
import { visitDocumentsApi, type VisitDocument, type VisitDocumentWithLetterhead, type Letterhead } from '../../api/visit-documents';
import { Badge, Button, useToast } from '../ui';
import { dateLocale } from '../../utils/date';
import { downloadMedicalRest, printMedicalReport } from './print';

export interface MedicalReportListProps {
  documents: readonly VisitDocument[];
  letterhead: Letterhead;
  /** Visit Documents Print - *Print*. */
  canPrint: boolean;
  /** Visit Documents Write - *Cancel*, and *Correct* while the visit's window is open. */
  canWrite: boolean;
  windowOpen: boolean;
  onCancel: (doc: VisitDocument) => void;
  onCorrect: (doc: VisitDocument) => void;
  onSave?: (doc: VisitDocument) => void;
  saving?: boolean;
}

/**
 * v1.63.14 (MVP §29 VD11): the visit's medical reports, newest first - number, date, status, signer; *Print* (a cancelled one reprints under CANCELLED), *Cancel* and *Correct*.
 */
export function MedicalReportList({ documents, letterhead, canPrint, canWrite, windowOpen, onCancel, onCorrect, onSave, saving }: MedicalReportListProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const arabic = i18n.language.startsWith('ar');

  const exportDocument = async (doc: VisitDocument, download = false) => {
    try {
      const full: VisitDocumentWithLetterhead = doc.has_provider_assets && !doc.provider_assets
        ? await visitDocumentsApi.get(doc.id)
        : { ...doc, letterhead };
      if (download) await downloadMedicalRest(full);
      else await printMedicalReport(full, doc.encounter.status === 'cancelled');
    } catch {
      toast.show({ variant: 'error', message: t('reports.menu.error') });
    }
  };

  return (
    <ul className="divide-y divide-border rounded-md border border-border" data-testid="medical-report-list">
      {documents
        .slice()
        .reverse()
        .map((doc) => {
          const issued = doc.status === 'issued';
          const signer = (arabic && doc.issuer.name_ar) || doc.issuer.name;
          return (
            <li key={doc.id} className="p-ds-3" data-testid="medical-report-row" data-status={doc.status}>
              <div className="flex flex-wrap items-center gap-ds-2">
                <span className="text-md font-semibold text-text" dir="ltr">{doc.number}</span>
                <Badge variant={issued ? 'success' : 'danger'}>{t(`visitDocuments.statuses.${doc.status}`)}</Badge>
                {doc.encounter.status === 'cancelled' && <Badge variant="warning">{t('visitDocuments.report.visit_cancelled')}</Badge>}
                {!doc.wording_confirmed && <Badge variant="neutral">{t('visitDocuments.report.sample')}</Badge>}
                <span className="text-sm text-text-secondary">
                  {new Date(doc.issued_at).toLocaleDateString(dateLocale(i18n.language))} · {signer}
                </span>
              </div>
              {doc.cancelled?.reason && <p className="mt-ds-1 text-sm text-text-secondary">{t('visitDocuments.report.cancelled_because', { reason: doc.cancelled.reason })}</p>}
              {doc.superseded_by && <p className="mt-ds-1 text-sm text-text-secondary">{t('visitDocuments.report.corrected_by', { number: doc.superseded_by.number })}</p>}
              <div className="mt-ds-2 flex flex-wrap items-center gap-ds-2">
                {canPrint && (
                  <Button size="sm" variant="secondary" aria-label={t('visitDocuments.report.print_named', { number: doc.number })} onClick={() => void exportDocument(doc)}>
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    {t('visitDocuments.report.print')}
                  </Button>
                )}
                {canPrint && doc.kind === 'medical_rest_recommendation' && (
                  <Button size="sm" variant="secondary" onClick={() => void exportDocument(doc, true)}>
                    <FileDown className="h-4 w-4" aria-hidden="true" />
                    {t('visitDocuments.rest.download_pdf')}
                  </Button>
                )}
                {onSave && issued && (
                  <Button size="sm" variant="secondary" disabled={saving} onClick={() => onSave(doc)}>
                    {t('visitDocuments.report.save')}
                  </Button>
                )}
                {canWrite && issued && windowOpen && (
                  <Button size="sm" variant="secondary" aria-label={t('visitDocuments.report.correct_named', { number: doc.number })} onClick={() => onCorrect(doc)}>
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    {t('visitDocuments.report.correct')}
                  </Button>
                )}
                {canWrite && issued && (
                  <Button size="sm" variant="ghost" className="hover:text-danger" aria-label={t('visitDocuments.report.cancel_named', { number: doc.number })} onClick={() => onCancel(doc)}>
                    <Ban className="h-4 w-4" aria-hidden="true" />
                    {t('visitDocuments.report.cancel')}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
    </ul>
  );
}

export default MedicalReportList;
