import React, { type ReactNode, type TextareaHTMLAttributes } from 'react';
import { cn } from './cn';
import { FormField, describedBy } from './FormField';
import { controlClasses } from './Input';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  hint?: string;
  error?: string;
  /** 040: a small control at the end of the label row (see `FormField.action`). */
  labelAction?: ReactNode;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, hint, error, labelAction, className = '', required, id, name, rows = 4, ...props }, ref) => {
    const fieldId = id ?? name;
    return (
      <FormField htmlFor={fieldId} label={label} hint={hint} error={error} required={required} action={labelAction}>
        <textarea
          ref={ref}
          id={fieldId}
          name={name}
          rows={rows}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(fieldId, hint, error)}
          className={cn(controlClasses, 'min-h-[100px] resize-y', className)}
          {...props}
        />
      </FormField>
    );
  }
);

Textarea.displayName = 'Textarea';
