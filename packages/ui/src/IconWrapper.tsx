import type { ReactNode } from 'react';
import { cn } from './cn';

export type IconWrapperVariant = 'primary' | 'blue' | 'amber' | 'green' | 'neutral';

export interface IconWrapperProps {
  variant?: IconWrapperVariant;
  size?: 'md' | 'sm';
  // Accessible name; without it the wrapper is decorative.
  label?: string;
  className?: string;
  children: ReactNode;
}

const variants: Record<IconWrapperVariant, string> = {
  primary: 'bg-primary-light text-primary',
  blue: 'bg-info-bg text-info',
  amber: 'bg-warning-bg text-warning',
  green: 'bg-success-bg text-success',
  neutral: 'bg-accent-soft text-text-secondary',
};

// Tinted square behind an icon (reference: .icon-wrapper, .icon-wrapper--*).
export const IconWrapper = ({ variant = 'primary', size = 'md', label, className = '', children }: IconWrapperProps) => (
  <span
    role={label ? 'img' : undefined}
    aria-label={label}
    aria-hidden={label ? undefined : true}
    className={cn(
      'inline-flex shrink-0 items-center justify-center rounded-sm [&>svg]:h-5 [&>svg]:w-5',
      size === 'md' ? 'h-[46px] w-[46px]' : 'h-8 w-8 [&>svg]:h-4 [&>svg]:w-4',
      variants[variant],
      className
    )}
  >
    {children}
  </span>
);
