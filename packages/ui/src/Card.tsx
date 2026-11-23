import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  title?: string;
  actions?: ReactNode;
  padding?: 'md' | 'none';
  children: ReactNode;
}

// Surface container (reference: .detail-card / .table-card family).
export const Card = ({ title, actions, padding = 'md', className = '', children, ...props }: CardProps) => (
  <section className={cn('rounded-md border border-border bg-surface shadow-xs', padding === 'md' && 'p-ds-5', className)} {...props}>
    {(title || actions) && (
      <header className="mb-ds-4 flex items-center justify-between gap-ds-3">
        {title && <h2 className="text-h3 text-text">{title}</h2>}
        {actions && <div className="flex items-center gap-ds-2">{actions}</div>}
      </header>
    )}
    {children}
  </section>
);
