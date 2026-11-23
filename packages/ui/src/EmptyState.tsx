import type { ReactNode } from 'react';
import { cn } from './cn';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

// Centered "nothing here yet" block (reference: .table-empty and friends).
export const EmptyState = ({ icon, title, description, action, className = '' }: EmptyStateProps) => (
  <div className={cn('flex flex-col items-center gap-ds-3 py-ds-8 text-center', className)}>
    {icon && (
      <span aria-hidden="true" className="text-text-faint [&>svg]:h-8 [&>svg]:w-8">
        {icon}
      </span>
    )}
    <p className="text-lg font-semibold text-text">{title}</p>
    {description && <p className="max-w-md text-md text-text-secondary">{description}</p>}
    {action}
  </div>
);

export interface SkeletonProps {
  variant?: 'text' | 'block' | 'circle';
  className?: string;
}

const skeletonVariants = {
  text: 'h-4 w-full rounded-sm',
  block: 'h-24 w-full rounded-md',
  circle: 'h-10 w-10 rounded-full',
};

export const Skeleton = ({ variant = 'text', className = '' }: SkeletonProps) => (
  <span aria-hidden="true" className={cn('block animate-pulse bg-table-header motion-reduce:animate-none', skeletonVariants[variant], className)} />
);
