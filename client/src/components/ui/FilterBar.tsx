import type { ReactNode } from 'react';
import { cn } from './cn';

// Row of filters/search controls above a table (reference: .filter-bar).
export const FilterBar = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div role="search" className={cn('mb-ds-5 flex flex-wrap items-end gap-ds-2', className)}>
    {children}
  </div>
);

export const FilterBarItem = ({ children, grow = false, className = '' }: { children: ReactNode; grow?: boolean; className?: string }) => (
  <div className={cn('min-w-filter', grow && 'flex-1', className)}>{children}</div>
);
