import React, { type SelectHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { cn } from './cn';
import { FormField, describedBy } from './FormField';
import { controlClasses } from './Input';

export interface SelectOption {
  value: string;
  /** Already translated by the caller. */
  label: string;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: string;
  error?: string;
  /** Rendered as a disabled first option when provided. */
  placeholder?: string;
  options: SelectOption[];
}

/**
 * Design-system drop-down: native <select> (RTL, keyboard and a11y for free)
 * with a custom chevron that mirrors in RTL (reference: .form-select).
 */
export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, hint, error, placeholder, options, className = '', required, id, name, onInput, ...props }, ref) => {
    const { t } = useTranslation();
    const selectId = id ?? name;

    const handleInvalid = (e: React.InvalidEvent<HTMLSelectElement>) => {
      e.currentTarget.setCustomValidity(t('common.required_field'));
    };

    const handleInput = (e: React.FormEvent<HTMLSelectElement>) => {
      e.currentTarget.setCustomValidity('');
      onInput?.(e as React.InputEvent<HTMLSelectElement>);
    };

    return (
      <FormField htmlFor={selectId} label={label} hint={hint} error={error} required={required}>
        <div className="relative">
          <select
            ref={ref}
            id={selectId}
            name={name}
            required={required}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy(selectId, hint, error)}
            onInvalid={handleInvalid}
            onInput={handleInput}
            className={cn(controlClasses, 'appearance-none pe-9', className)}
            {...props}
          >
            {placeholder && (
              <option value="" disabled>
                {placeholder}
              </option>
            )}
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary"
            aria-hidden="true"
          />
        </div>
      </FormField>
    );
  }
);

Select.displayName = 'Select';
