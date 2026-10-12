import { CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';
import { cn } from './cn';

export interface StepBarStep {
  id: string;
  label: string;
  done: boolean;
}

export interface StepBarProps {
  label: string;
  steps: readonly StepBarStep[];
  current: string | null;
  onSelect: (id: string) => void;
  className?: string;
}

/**
 * 018 research R1: a row of numbered steps with completion ticks. Guidance only — every step stays clickable,
 * nothing is locked. Scrolls sideways inside itself on narrow screens; logical spacing mirrors it in Arabic.
 */
export const StepBar = ({ label, steps, current, onSelect, className }: StepBarProps) => {
  const { t } = useTranslation();
  return (
    <nav aria-label={label} data-testid="step-bar" className={className}>
      <ol className="flex gap-ds-1 overflow-x-auto pb-ds-2">
        {steps.map((step, index) => {
          const isCurrent = current === step.id;
          return (
            <li key={step.id} className="shrink-0">
              <Button
                variant="ghost"
                size="sm"
                data-step={step.id}
                data-done={step.done ? 'true' : undefined}
                aria-current={isCurrent ? 'step' : undefined}
                className={cn(isCurrent && 'bg-primary-light font-semibold text-primary-strong hover:bg-primary-light')}
                onClick={() => onSelect(step.id)}
              >
                {step.done ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
                    <span className="sr-only">{t('stepbar.completed')}</span>
                  </>
                ) : (
                  <span className="tabular-nums" aria-hidden="true">{index + 1}</span>
                )}
                {step.label}
              </Button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
};

StepBar.displayName = 'StepBar';
