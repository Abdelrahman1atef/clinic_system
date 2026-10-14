import type { ReactNode } from 'react';
import { cn } from './cn';

export interface PageHeaderProps {
  title: string;
  icon?: ReactNode;
  subtitle?: string;
  actions?: ReactNode;
  className?: string;
}

// Title row with optional icon, subtitle and action cluster (reference: .page-header).
export const PageHeader = ({ title, icon, subtitle, actions, className = '' }: PageHeaderProps) => (
  <div className={cn('mb-ds-6 flex flex-wrap items-center justify-between gap-ds-3', className)}>
    <div className="min-w-0">
      <h1 className="flex items-center gap-ds-2 text-h2 font-semibold text-text">
        {icon && <span className="inline-flex shrink-0 text-primary [&>svg]:h-6 [&>svg]:w-6" aria-hidden="true">{icon}</span>}
        <span className="truncate">{title}</span>
      </h1>
      {subtitle && <p className="mt-1 text-md text-text-secondary">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-ds-3">{actions}</div>}
  </div>
);
