import { useTranslation } from 'react-i18next';
import { Ban, Printer, RotateCcw, Send } from 'lucide-react';
import type { Letterhead, Prescription } from '../../api/prescriptions';
import { ReportMenu } from '../reports/ReportMenu';
import { Badge, Button, Card, useToast } from '../ui';
import { dateLocale } from '../../utils/date';
import { exportErrorMessage } from '../../utils/exportError';
import { doseLine, drugLine } from './labels';
import { prescriptionFileName, prescriptionPdf, printPrescription } from './print';

export interface IssuedCardProps {
  prescription: Prescription;
  letterhead: Letterhead;
  /** Prescriptions Print — *Print* and the print menu. */
  canPrint: boolean;
  /** Prescriptions Write on this visit — *Cancel*, and *Correct* while the window is open. */
  canWrite: boolean;
  windowOpen: boolean;
  onCancel: (prescription: Prescription) => void;
  onCorrect: (prescription: Prescription) => void;
  /** Phase 1b (RX17): *Send to patient* — given only to Prescriptions Print + Messages Send holders. */
  onSend?: (prescription: Prescription) => void;
}

/**
 * 053 (MVP v1.51 §28 RX8, RX15): an issued (or cancelled) prescription — its number, date, prescriber and drugs; *Print* (the
 * A5 PDF straight to the print dialog), the print menu (*Save PDF*, *Save to documents* in category `prescription`), *Cancel*
 * and *Correct*. A cancelled one says so (and reprints under CANCELLED); one of a visit cancelled later is marked.
 */
export function IssuedCard({ prescription: rx, letterhead, canPrint, canWrite, windowOpen, onCancel, onCorrect, onSend }: IssuedCardProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const arabic = i18n.language.startsWith('ar');
  const date = rx.issued_at ? new Date(rx.issued_at).toLocaleDateString(dateLocale(i18n.language)) : '';
  const prescriber = rx.prescriber_snapshot ?? rx.prescriber;
  const issued = rx.status === 'issued';
  const print = async () => {
    try {
      await printPrescription(rx, letterhead);
    } catch (err) {
      toast.show({ variant: 'error', message: exportErrorMessage(err, t) });
    }
  };

  return (
    <Card padding="none" className="p-ds-4" data-testid="issued-prescription" data-status={rx.status}>
      <div className="flex flex-wrap items-center gap-ds-2">
        <h3 className="text-md font-semibold text-text" dir={rx.number ? 'ltr' : undefined}>{rx.number ?? t('prescriptions.panel.draft_title')}</h3>
        <Badge variant={issued ? 'success' : rx.status === 'draft' ? 'neutral' : 'danger'}>{t(`prescriptions.statuses.${rx.status}`)}</Badge>
        {rx.visit_cancelled && <Badge variant="warning">{t('prescriptions.panel.visit_cancelled')}</Badge>}
        <span className="text-sm text-text-secondary">
          {date}
          {prescriber ? ` · ${(arabic && prescriber.name_ar) || prescriber.name}` : ''}
        </span>
      </div>
      <ol className="mt-ds-2 space-y-ds-1 text-sm">
        {rx.items.map((item) => (
          <li key={item.id}>
            <span className="font-medium text-text" dir="ltr">{drugLine(item, t)}</span>
            <span className="text-text-secondary"> — {doseLine(item, t)}</span>
          </li>
        ))}
      </ol>
      {rx.status === 'cancelled' && rx.cancel_reason && <p className="mt-ds-2 text-sm text-text-secondary">{t('prescriptions.panel.cancelled_because', { reason: rx.cancel_reason })}</p>}
      <div className="mt-ds-3 flex flex-wrap items-center gap-ds-2">
        {canPrint && issued && (
          <Button size="sm" onClick={() => void print()}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            {t('prescriptions.panel.print')}
          </Button>
        )}
        {/* Phase 1b (RX17): the issued prescription as text on the clinic's channel. */}
        {onSend && issued && (
          <Button size="sm" variant="secondary" onClick={() => onSend(rx)} data-testid="send-to-patient">
            <Send className="h-4 w-4" aria-hidden="true" />
            {t('prescriptions.send.action')}
          </Button>
        )}
        {canPrint && rx.status !== 'draft' && (
          <ReportMenu
            kind="prescription"
            category="prescription"
            label={t('prescriptions.panel.more')}
            patientId={rx.patient_id}
            subjectId={rx.id}
            encounterId={rx.encounter_id}
            fileName={prescriptionFileName(rx)}
            buildPdfBlob={() => prescriptionPdf(rx, letterhead)}
          />
        )}
        {canWrite && issued && windowOpen && (
          <Button size="sm" variant="secondary" onClick={() => onCorrect(rx)}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {t('prescriptions.panel.correct')}
          </Button>
        )}
        {canWrite && issued && (
          <Button size="sm" variant="ghost" className="hover:text-danger" onClick={() => onCancel(rx)}>
            <Ban className="h-4 w-4" aria-hidden="true" />
            {t('prescriptions.panel.cancel')}
          </Button>
        )}
      </div>
    </Card>
  );
}

export default IssuedCard;
