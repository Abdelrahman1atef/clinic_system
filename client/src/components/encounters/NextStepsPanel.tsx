import { useTranslation } from 'react-i18next';
import { CalendarPlus, CheckCircle2, LayoutList, Printer, X } from 'lucide-react';
import { Button } from '../ui';

export interface NextStepsPanelProps {
  /** *Book follow-up* — given when a follow-up is needed, not booked yet, and the user may book. */
  onBookFollowUp?: () => void;
  /** *Back to Today* — given when the user may open the Today board. */
  onBackToToday?: () => void;
  onPrint: () => void;
  onDismiss: () => void;
  busy?: boolean;
}

/**
 * 021 contracts/ui.md §5 (FR-030; MVP v1.16 §9 rule 21): what to do once the visit is completed — *Book follow-up*,
 * *Back to Today*, *Print visit summary*. *Create invoice* joins them once billing (022) exists.
 */
export function NextStepsPanel({ onBookFollowUp, onBackToToday, onPrint, onDismiss, busy = false }: NextStepsPanelProps) {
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
        <Button size="sm" variant="secondary" onClick={onPrint}>
          <Printer className="h-4 w-4" aria-hidden="true" />
          {t('visit.nextSteps.print')}
        </Button>
        {/* 022: *Create invoice* is offered here once billing (MVP §12) is implemented. */}
      </div>
    </section>
  );
}

export default NextStepsPanel;
