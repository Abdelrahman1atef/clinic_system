import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  title?: string;
  actions?: ReactNode;
  padding?: 'md' | 'none';
  /** Compact cards for dense work areas such as encounter findings. */
  compact?: boolean;
  children: ReactNode;
}

// Surface container (reference: .detail-card / .table-card family).
export const Card = ({ title, actions, padding = 'md', compact = false, className = '', children, ...props }: CardProps) => (
  <section className={cn('rounded-md border border-border bg-surface shadow-xs', padding === 'md' && (compact ? 'p-ds-3' : 'p-ds-5'), className)} {...props}>
    {(title || actions) && (
      <header className={cn('flex items-center justify-between gap-ds-3', compact ? 'mb-ds-2' : 'mb-ds-4')}>
        {title && <h2 className={cn(compact ? 'text-md font-semibold' : 'text-h3', 'text-text')}>{title}</h2>}
        {actions && <div className="flex items-center gap-ds-2">{actions}</div>}
      </header>
    )}
    {children}
  </section>
);
