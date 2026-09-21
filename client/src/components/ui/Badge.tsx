import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export type BadgeVariant = 'success' | 'warning' | 'info' | 'danger' | 'primary' | 'secondary' | 'neutral';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  size?: 'md' | 'lg';
  children: ReactNode;
}

const variants: Record<BadgeVariant, string> = {
  success: 'bg-success-bg text-success-text border-success-bg',
  warning: 'bg-warning-bg text-warning-text border-warning-bg',
  info: 'bg-info-bg text-info-text border-info-bg',
  danger: 'bg-danger-bg text-danger-text border-danger-bg',
  primary: 'bg-primary-soft text-primary-strong border-primary-soft',
  secondary: 'bg-table-header text-text-secondary border-border',
  neutral: 'bg-accent-soft text-text-secondary border-accent-soft',
};

// Status chip (reference: .badge, .badge-*, .badge-lg).
export const Badge = ({ variant = 'neutral', size = 'md', className = '', children, ...props }: BadgeProps) => (
  <span
    className={cn(
      'inline-block whitespace-nowrap rounded-pill border font-semibold leading-[1.55]',
      size === 'lg' ? 'px-ds-4 py-[6px] text-md' : 'px-[11px] py-[3px] text-[12px]',
      variants[variant],
      className
    )}
    {...props}
  >
    {children}
  </span>
);
