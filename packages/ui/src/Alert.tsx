import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { cn } from './cn';
import { Button } from './Button';

export type AlertVariant = 'error' | 'success' | 'info' | 'warning';

export interface AlertProps {
  variant: AlertVariant;
  children: ReactNode;
  className?: string;
  /** When provided, renders a dismiss button at the logical end. */
  onDismiss?: () => void;
  /** Optional leading icon (013 B008-5 — the profile's allergy / condition / medication alerts). */
  icon?: ReactNode;
}

const styles: Record<AlertVariant, string> = {
  error: 'bg-danger-bg text-danger-text border-danger-bg',
  success: 'bg-success-bg text-success-text border-success-bg',
  info: 'bg-info-bg text-info-text border-info-bg',
  warning: 'bg-warning-bg text-warning-text border-warning-bg',
};

/** Inline banner for form summaries, page-level errors and success notices (reference: .auth-alert). */
export const Alert = ({ variant, children, className = '', onDismiss, icon }: AlertProps) => {
  const { t } = useTranslation();
  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={cn('flex items-start gap-ds-2 rounded-sm border p-ds-3 text-md', styles[variant], className)}
    >
      {icon && (
        <span aria-hidden="true" className="mt-0.5 shrink-0 [&>svg]:h-4 [&>svg]:w-4">
          {icon}
        </span>
      )}
      <div className="min-w-0 flex-1">{children}</div>
      {onDismiss && (
        <Button variant="ghost" size="sm" iconOnly aria-label={t('common.dismiss')} onClick={onDismiss} className="-me-1 -mt-1 text-current">
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
};
