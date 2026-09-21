import type { ReactNode } from 'react';
import { cn } from './cn';
import { IconWrapper, type IconWrapperVariant } from './IconWrapper';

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
      'flex items-center justify-between gap-ds-4 rounded-md border border-border bg-surface px-ds-6 py-ds-5 shadow-xs transition duration-base ease-ds hover:shadow-md',
      className
    )}
  >
    <div className="min-w-0">
      <div className="text-[15px] font-medium text-text-secondary">{label}</div>
      <div className="mt-1 text-[28px] font-bold leading-tight tabular-nums text-text" dir="ltr">
        {value}
      </div>
      {hint && <div className="mt-1 text-sm text-text-faint">{hint}</div>}
    </div>
    {icon && <IconWrapper variant={iconVariant}>{icon}</IconWrapper>}
  </div>
);

export const StatsGrid = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={cn('mb-ds-7 grid grid-cols-2 gap-ds-5 xl:grid-cols-4', className)}>{children}</div>
);
