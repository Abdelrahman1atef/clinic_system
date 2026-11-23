import type { ReactNode } from 'react';
import { cn } from './cn';
import type { IconWrapperVariant } from './IconWrapper';

const ICON_TONE: Record<IconWrapperVariant, string> = {
  primary: 'text-primary',
  blue: 'text-info',
  amber: 'text-warning',
  green: 'text-success',
  neutral: 'text-text-faint',
};

export interface StatCardProps {
  label: string;
  value: string | number;
  icon?: ReactNode;
  iconVariant?: IconWrapperVariant;
  hint?: string;
  className?: string;
}

// KPI tile (reference: .stat-card, .stat-value, .stat-label).
export const StatCard = ({ label, value, icon, iconVariant = 'primary', hint, className = '' }: StatCardProps) => (
  <div
    className={cn(
      'flex items-center justify-between gap-ds-4 rounded-md border border-border bg-surface px-ds-6 py-ds-5',
      className
    )}
  >
    <div className="min-w-0">
      <div className="text-sm font-semibold text-text-secondary">{label}</div>
      <div className="mt-ds-2 text-[28px] font-bold leading-none tabular-nums text-text" dir="ltr">
        {value}
      </div>
      {hint && <div className="mt-1 text-sm text-text-faint">{hint}</div>}
    </div>
    {icon && (
      <span aria-hidden="true" className={cn('inline-flex shrink-0 self-start [&>svg]:h-5 [&>svg]:w-5', ICON_TONE[iconVariant])}>
        {icon}
      </span>
    )}
  </div>
);

export const StatsGrid = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={cn('mb-ds-7 grid grid-cols-2 gap-ds-5 xl:grid-cols-4', className)}>{children}</div>
);
