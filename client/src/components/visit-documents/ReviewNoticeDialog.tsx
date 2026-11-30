import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarPlus, FileDown, Printer } from 'lucide-react';
import { isApiError } from '../../api/client';
import { visitDocumentsApi, type ReviewNotice } from '../../api/visit-documents';
import { Alert, Button, Modal, Skeleton, useToast } from '../ui';
import { dateLocale } from '../../utils/date';
import { downloadReviewNotice, printReviewNotice, reviewNoticeFileName, reviewNoticePdf } from './print';
import { saveReportToDocuments } from './saveReport';
import { useDocumentsRefresh } from '../documents/documents-refresh';
import { usePermissions } from '../../hooks/usePermissions';

export interface ReviewNoticeDialogProps {
  open: boolean;
  encounterId: string;
  patientId: string;
  onClose: () => void;
  /** The visit's *Book follow-up* - given only to a holder of Appointments Create. */
  onBookFollowUp?: () => void | Promise<void>;
}

/**
 * v1.63.14 (MVP §29 VD6): the review notice - nothing is recorded but the print. The visit's follow-up date (else the patient's next booked appointment) and the clinic's
 * wording in both languages, then *Print*. With no date the server refuses (409 `visit_document.no_follow_up`): the dialog says so and offers *Book follow-up*.
 */
export function ReviewNoticeDialog({ open, encounterId, patientId, onClose, onBookFollowUp }: ReviewNoticeDialogProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const { bump } = useDocumentsRefresh();
  const [notice, setNotice] = useState<ReviewNotice | null>(null);
  const [error, setError] = useState<{ message: string; noFollowUp: boolean } | null>(null);
  const [booking, setBooking] = useState(false);
  const [exporting, setExporting] = useState<'print' | 'download' | 'save' | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setNotice(null);
    setError(null);
    visitDocumentsApi
      .reviewNotice(encounterId)
      .then((data) => live && setNotice(data))
      // The only 409 this read answers is `visit_document.no_follow_up` (VD6).
      .catch((err: unknown) => live && setError({ message: isApiError(err) ? err.message : t('errors.unexpected'), noFollowUp: isApiError(err) && err.status === 409 }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, encounterId]);

  const exportNotice = async (action: 'print' | 'download' | 'save') => {
    if (!notice) return;
    setExporting(action);
    try {
      if (action === 'save') {
        const blob = await reviewNoticePdf(notice, patientId);
        await saveReportToDocuments({ patientId, encounterId, blob, fileName: reviewNoticeFileName(notice) });
        bump();
        toast.show({ variant: 'success', message: t('reports.menu.saved_to_documents') });
      } else {
        await (action === 'print' ? printReviewNotice : downloadReviewNotice)(notice, patientId);
      }
    } catch {
      toast.show({ variant: 'error', message: t('reports.menu.error') });
    } finally {
      setExporting(null);
    }
  };

  const book = async () => {
    if (!onBookFollowUp) return;
    setBooking(true);
    try {
      await onBookFollowUp();
    } catch (err) {
      setError({ message: isApiError(err) ? err.message : t('errors.unexpected'), noFollowUp: true });
    } finally {
      setBooking(false);
    }
  };

  const day = notice ? new Date(`${notice.follow_up.date.slice(0, 10)}T00:00:00`).toLocaleDateString(dateLocale(i18n.language)) : '';

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={t('visitDocuments.notice.title')}
      footer={
        <>
          {notice && (
            <Button disabled={exporting !== null} isLoading={exporting === 'print'} onClick={() => void exportNotice('print')}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              {t('visitDocuments.notice.print')}
            </Button>
          )}
          {notice && (
            <Button variant="secondary" disabled={exporting !== null} isLoading={exporting === 'download'} onClick={() => void exportNotice('download')}>
              <FileDown className="h-4 w-4" aria-hidden="true" />
              {t('visitDocuments.rest.download_pdf')}
            </Button>
          )}
          {notice && can('visit_documents', 'print') && can('documents', 'upload') && (
            <Button variant="secondary" disabled={exporting !== null} isLoading={exporting === 'save'} onClick={() => void exportNotice('save')}>
              {t('visitDocuments.report.save')}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        {!notice && !error && (
          <div>
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton variant="block" />
          </div>
        )}
        {error && (
          <div className="space-y-ds-3" data-testid="review-notice-error">
            <Alert variant={error.noFollowUp ? 'warning' : 'error'}>{error.message}</Alert>
            {error.noFollowUp && onBookFollowUp && (
              <Button variant="secondary" isLoading={booking} onClick={() => void book()}>
                <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                {t('visitDocuments.notice.book')}
              </Button>
            )}
          </div>
        )}
        {notice && (
          <div className="space-y-ds-3" data-testid="review-notice-preview">
            <p className="text-md text-text">
              {t('visitDocuments.notice.date_line', { date: day })}
              {notice.follow_up.time ? ` · ${notice.follow_up.time}` : ''}
              {notice.follow_up.reason ? ` · ${notice.follow_up.reason}` : ''}
            </p>
            <p className="text-sm text-text-secondary">{t(`visitDocuments.notice.source_${notice.follow_up.source}`)}</p>
            <div className="grid gap-ds-3 md:grid-cols-2">
              <div className="rounded-md border border-border p-ds-3">
                <p className="mb-ds-1 text-sm font-semibold text-text-secondary">{t('visitDocuments.notice.english')}</p>
                <p className="whitespace-pre-wrap text-md text-text" dir="ltr" data-testid="review-notice-en">{notice.body_en}</p>
              </div>
              <div className="rounded-md border border-border p-ds-3">
                <p className="mb-ds-1 text-sm font-semibold text-text-secondary">{t('visitDocuments.notice.arabic')}</p>
                <p className="whitespace-pre-wrap text-md text-text" dir="rtl" data-testid="review-notice-ar">{notice.body_ar}</p>
              </div>
            </div>
            <p className="text-sm text-text-secondary">{t('visitDocuments.notice.no_record')}</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

export default ReviewNoticeDialog;
