import React, { type SelectHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';

export interface SelectOption {
  value: string;
  /** Already translated by the caller. */
  label: string;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  /** Rendered as a disabled first option when provided. */
  placeholder?: string;
  options: SelectOption[];
}

/**
 * Design-system drop-down. Native <select> so RTL, keyboard navigation and
 * accessibility behave like the platform; styled to match <Input>.
 */
export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, error, placeholder, options, className = '', required, id, name, onInput, ...props }, ref) => {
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
      <div className="w-full">
        {label && (
          <label htmlFor={selectId} className="block text-sm font-medium text-gray-700 mb-1">
            {label} {required && <span className="text-red-500" aria-hidden="true">*</span>}
          </label>
        )}
        <select
          ref={ref}
          id={selectId}
          name={name}
          required={required}
          aria-invalid={error ? true : undefined}
          onInvalid={handleInvalid}
          onInput={handleInput}
          className={`mt-1 block w-full border ${
            error ? 'border-red-500' : 'border-gray-300'
          } rounded-md shadow-sm py-2 px-3 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm ${className}`}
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
        {error && <p className="mt-1 text-sm text-red-500" role="alert">{error}</p>}
      </div>
    );
  }
);

Select.displayName = 'Select';
