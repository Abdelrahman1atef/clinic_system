import { cn } from './cn';

export interface ProgressBarProps {
  /** The current value, clamped to [`min`, `max`]. */
  value: number;
  min?: number;
  max?: number;
  /** Shown above the bar (e.g. "995 / 1,000"). */
  label?: string;
  className?: string;
  /** 028: the fill's colour — `warning` near a limit (80 %), `danger` at it (100 %); `primary` by default. */
  tone?: 'primary' | 'warning' | 'danger';
}

const FILL: Record<NonNullable<ProgressBarProps['tone']>, string> = { primary: 'bg-primary', warning: 'bg-warning', danger: 'bg-danger' };

/**
 * 026 US5 (R32, constitution IV): a determinate progress bar — `role="progressbar"` with the live value, fed to the
 * design system before any page uses it (the import page polls `apply`'s progress with this). Token colours only; the
 * fill grows from the logical start (`start-0`), so it mirrors correctly in Arabic.
 */
export const ProgressBar = ({ value, min = 0, max = 100, label, className, tone = 'primary' }: ProgressBarProps) => {
  const clamped = Math.min(max, Math.max(min, value));
  const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0;
  return (
    <div className={cn('w-full', className)}>
      {label && (
        <div className="mb-ds-1 text-sm text-text-secondary" dir="ltr">
          {label}
        </div>
      )}
      <div role="progressbar" aria-valuenow={clamped} aria-valuemin={min} aria-valuemax={max} className="relative h-2 w-full overflow-hidden rounded-pill bg-table-header">
        <div className={cn('absolute inset-y-0 start-0 rounded-pill transition-[width] duration-base ease-ds', FILL[tone])} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
};

ProgressBar.displayName = 'ProgressBar';
