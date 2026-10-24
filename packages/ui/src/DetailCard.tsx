import type { ReactNode } from 'react';
import { cn } from './cn';
import { Card } from './Card';

export interface DetailCardProps {
  title?: string;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

// Two-column label/value card (reference: .detail-card, .detail-info-row).
export const DetailCard = ({ title, actions, className = '', children }: DetailCardProps) => (
  <Card title={title} actions={actions} className={className}>
    <dl className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">{children}</dl>
  </Card>
);

export interface DetailRowProps {
  label: string;
  value: ReactNode;
  icon?: ReactNode;
  full?: boolean;
}

export const DetailRow = ({ label, value, icon, full = false }: DetailRowProps) => (
  <div className={cn('min-w-0', full && 'md:col-span-2')}>
    <dt className="flex items-center gap-ds-1 text-[12px] font-semibold uppercase tracking-wide text-text-secondary">
      {icon && <span className="inline-flex text-primary [&>svg]:h-4 [&>svg]:w-4" aria-hidden="true">{icon}</span>}
      {label}
    </dt>
    <dd className="mt-1 break-words text-md text-text">{value}</dd>
  </div>
);
