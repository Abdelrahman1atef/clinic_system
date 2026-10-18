import React, { type InputHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from './cn';
import { FormField, describedBy } from './FormField';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  /** Field-level message rendered under the control (e.g. from ApiError.fieldErrors). */
  error?: string;
}

/** Shared control styling (reference: .form-input / .form-select / .form-textarea). */
export const controlClasses =
  'block w-full rounded-sm border bg-surface px-[14px] py-[10px] text-md text-text placeholder:text-text-faint ' +
  'transition duration-base ease-ds focus:outline-none focus:ring-4 ' +
  'border-control-border focus:border-primary focus:ring-primary-light ' +
  'aria-invalid:border-danger aria-invalid:focus:ring-danger-bg disabled:opacity-60 disabled:bg-surface-subtle';

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ label, hint, error, className = '', required, id, name, onInput, ...props }, ref) => {
    const { t } = useTranslation();
    const inputId = id ?? name;

    const handleInvalid = (e: React.InvalidEvent<HTMLInputElement>) => {
      e.currentTarget.setCustomValidity(t('common.required_field'));
    };

    const handleInput = (e: React.FormEvent<HTMLInputElement>) => {
      e.currentTarget.setCustomValidity('');
      onInput?.(e as React.InputEvent<HTMLInputElement>);
    };

    return (
      <FormField htmlFor={inputId} label={label} hint={hint} error={error} required={required}>
        <input
          ref={ref}
          id={inputId}
          name={name}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(inputId, hint, error)}
          onInvalid={handleInvalid}
          onInput={handleInput}
          className={cn(controlClasses, className)}
          {...props}
        />
      </FormField>
    );
  }
);

Input.displayName = 'Input';
