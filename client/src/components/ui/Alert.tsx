import type { ReactNode } from 'react';

export interface AlertProps {
  variant: 'error' | 'success' | 'info';
  children: ReactNode;
  className?: string;
}

const styles: Record<AlertProps['variant'], string> = {
  error: 'bg-red-50 text-red-700 border-red-200',
  success: 'bg-green-50 text-green-700 border-green-200',
  info: 'bg-blue-50 text-blue-700 border-blue-200',
};

/** Inline banner used for form summaries, page-level errors and success notices. */
export const Alert = ({ variant, children, className = '' }: AlertProps) => (
  <div
    role={variant === 'error' ? 'alert' : 'status'}
    className={`border rounded-md p-3 text-sm ${styles[variant]} ${className}`}
  >
    {children}
  </div>
);
