import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarPlus, CheckCircle2, Info, LayoutList, Pill, Receipt, Send, X } from 'lucide-react';
import { Button } from '../ui';

export interface NextStepsPanelProps {
  /** *Book follow-up* — given when a follow-up is needed, not booked yet, and the user may book. */
  onBookFollowUp?: () => void;
  /** *Back to Today* — given when the user may open the Today board. */
  onBackToToday?: () => void;
  /** 022 US2: *Open invoice* — given when the visit's invoice exists and the user may read invoices. */
  onOpenInvoice?: () => void;
  /**
   * MVP v1.17 §12 rule 27 (revised 2026-10-08): *Create invoice* — given for a visit left *Not invoiced* (no invoice, no
   * no-charge reason) when the user may create one.
   */
  onCreateInvoice?: () => void;
  /** Rule 27: the visit was completed with no charge — the panel offers no invoice and reminds the doctor of unrecorded work. */
  noCharge?: boolean;
  /** 053 (MVP v1.51 §9 rule 21): *Print prescription* — the visit's latest issued prescription, for a Prescriptions Print holder. */
  onPrintPrescription?: () => void;
  /** 053 phase 1b (§9 rule 21, §28 RX17): *Send to patient* — the latest issued prescription as text (Prescriptions Print + Messages Send). */
  onSendPrescription?: () => void;
  /** 021 US13 (T123): the visit report's `<ReportMenu>` (Print / Save PDF / Save to documents). */
  reportMenu: ReactNode;
  onDismiss: () => void;
  busy?: boolean;
  invoiceBusy?: boolean;
}

/**
 * 021 contracts/ui.md §5 (FR-030; MVP v1.16 §9 rule 21): what to do once the visit is completed — *Book follow-up*,
 * *Back to Today*, *Open invoice* (022: the draft the completion made) or *Create invoice*, *Print visit summary*. A visit
 * completed with nothing to bill (v1.17 rule 27) gets no invoice button but the hint to add a procedure that was done.
 */
export function NextStepsPanel({
  onBookFollowUp, onBackToToday, onOpenInvoice, onCreateInvoice, noCharge = false, onPrintPrescription, onSendPrescription, reportMenu, onDismiss, busy = false,
  invoiceBusy = false,
}: NextStepsPanelProps) {
  const { t } = useTranslation();
  return (
    <section
      role="region"
      aria-label={t('visit.nextSteps.title')}
      data-testid="next-steps"
      className="mb-ds-5 rounded-md border border-success bg-success-bg p-ds-4 print:hidden"
    >
      <div className="flex flex-wrap items-start justify-between gap-ds-3">
        <div className="flex items-start gap-ds-2">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success-text" aria-hidden="true" />
          <div>
            <h2 className="text-md font-semibold text-success-text">{t('visit.nextSteps.title')}</h2>
            <p className="text-sm text-text">{t('visit.nextSteps.intro')}</p>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onDismiss} aria-label={t('visit.nextSteps.dismiss')}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      {noCharge && (
        <p className="mt-ds-3 flex items-center gap-ds-2 text-sm text-text" data-testid="no-charge-hint">
          <Info className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          {t('billing.no_charge.hint')}
        </p>
      )}
      <div className="mt-ds-3 flex flex-wrap gap-ds-2">
        {onBookFollowUp && (
          <Button size="sm" isLoading={busy} onClick={onBookFollowUp}>
            <CalendarPlus className="h-4 w-4" aria-hidden="true" />
            {t('visit.nextSteps.book_follow_up')}
          </Button>
        )}
        {onBackToToday && (
          <Button size="sm" variant="secondary" onClick={onBackToToday}>
            <LayoutList className="h-4 w-4" aria-hidden="true" />
            {t('visit.nextSteps.back_to_today')}
          </Button>
        )}
        {onOpenInvoice && (
          <Button size="sm" variant="secondary" onClick={onOpenInvoice}>
            <Receipt className="h-4 w-4" aria-hidden="true" />
            {t('visit.nextSteps.open_invoice')}
          </Button>
        )}
        {!onOpenInvoice && !noCharge && onCreateInvoice && (
          <Button size="sm" variant="secondary" isLoading={invoiceBusy} onClick={onCreateInvoice}>
            <Receipt className="h-4 w-4" aria-hidden="true" />
            {t('visit.nextSteps.create_invoice')}
          </Button>
        )}
        {onPrintPrescription && (
          <Button size="sm" variant="secondary" onClick={onPrintPrescription}>
            <Pill className="h-4 w-4" aria-hidden="true" />
            {t('visit.nextSteps.print_prescription')}
          </Button>
        )}
        {onSendPrescription && (
          <Button size="sm" variant="secondary" onClick={onSendPrescription}>
            <Send className="h-4 w-4" aria-hidden="true" />
            {t('visit.nextSteps.send_prescription')}
          </Button>
        )}
        {reportMenu}
      </div>
    </section>
  );
}

export default NextStepsPanel;
