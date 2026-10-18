import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> {
  label: ReactNode;
  hint?: string;
  className?: string;
}

/** Native checkbox with the design-system focus ring and label (reference: .form-check). */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(({ label, hint, className = '', disabled, ...rest }, ref) => (
  <label className={cn('flex items-start gap-ds-2', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer', className)}>
    <input
      ref={ref}
      type="checkbox"
      disabled={disabled}
      className="mt-[3px] h-4 w-4 shrink-0 rounded border border-control-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      {...rest}
    />
    <span className="min-w-0">
      <span className="block text-md text-text">{label}</span>
      {hint && <span className="block text-sm text-text-secondary">{hint}</span>}
    </span>
  </label>
));
Checkbox.displayName = 'Checkbox';
