import type { ReactNode } from 'react';
import { cn } from './cn';

export interface FormFieldProps {
  /** Id of the control this field wraps (label `htmlFor`, hint/error ids derive from it). */
  htmlFor?: string;
  label?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  /** 040: a small control at the end of the label row (the clinic app's *Suggestions* button). */
  action?: ReactNode;
  className?: string;
  /** Inline controls (e.g. toolbar switches) size to their content instead of filling a row. */
  inline?: boolean;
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
export const FormField = ({ htmlFor, label, hint, error, required, action, className, inline = false, children }: FormFieldProps) => {
  const labelNode = label && (
    <label htmlFor={htmlFor} className={cn(!action && 'mb-[6px]', 'block text-sm font-semibold text-text')}>
      {label}
      {required && (
        <span className="text-danger ms-1" aria-hidden="true">
          *
        </span>
      )}
    </label>
  );
  return (
    <div className={cn(inline ? 'inline-block' : 'w-full', className)}>
      {action ? (
        // The action's own height is pulled back into the row, so the field lines up with its neighbours.
        <div className="mb-[6px] flex min-h-5 flex-wrap items-center justify-between gap-x-ds-2">
          {labelNode || <span aria-hidden="true" />}
          <span className="-my-[6px] inline-flex">{action}</span>
        </div>
      ) : (
        labelNode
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
};
