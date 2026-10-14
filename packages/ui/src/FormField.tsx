import type { ReactNode } from 'react';
import { cn } from './cn';

export interface FormFieldProps {
  /** Id of the control this field wraps (label `htmlFor`, hint/error ids derive from it). */
  htmlFor?: string;
  label?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}

export const hintId = (id?: string) => (id ? `${id}-hint` : undefined);
export const errorId = (id?: string) => (id ? `${id}-error` : undefined);

/** Builds the `aria-describedby` value for a control from its hint/error presence. */
export const describedBy = (id: string | undefined, hint?: string, error?: string) =>
  [hint ? hintId(id) : undefined, error ? errorId(id) : undefined].filter(Boolean).join(' ') || undefined;

/**
 * Label + control + hint/error stack shared by Input, Select and Textarea
 * (reference: .form-group / .form-label / .form-hint / .field-error).
 */
export const FormField = ({ htmlFor, label, hint, error, required, className, children }: FormFieldProps) => (
  <div className={cn('w-full', className)}>
    {label && (
      <label htmlFor={htmlFor} className="mb-[6px] block text-sm font-semibold text-text">
        {label}
        {required && (
          <span className="text-danger ms-1" aria-hidden="true">
            *
          </span>
        )}
      </label>
    )}
    {children}
    {hint && (
      <p id={hintId(htmlFor)} className="mt-1 text-[12px] text-text-secondary">
        {hint}
      </p>
    )}
    {error && (
      <p id={errorId(htmlFor)} className="mt-1 text-[12px] font-medium text-danger" role="alert">
        {error}
      </p>
    )}
  </div>
);
