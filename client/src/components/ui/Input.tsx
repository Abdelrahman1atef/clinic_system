import React, { type InputHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  /** Field-level message rendered under the control (e.g. from ApiError.fieldErrors). */
  error?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, className = '', required, id, name, onInput, ...props }, ref) => {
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
      <div className="w-full">
        {label && (
          <label htmlFor={inputId} className="block text-sm font-medium text-gray-700 mb-1">
            {label} {required && <span className="text-red-500" aria-hidden="true">*</span>}
          </label>
        )}
        <input
          ref={ref}
          id={inputId}
          name={name}
          required={required}
          aria-invalid={error ? true : undefined}
          onInvalid={handleInvalid}
          onInput={handleInput}
          className={`mt-1 block w-full border ${
            error ? 'border-red-500' : 'border-gray-300'
          } rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm ${className}`}
          {...props}
        />
        {error && <p className="mt-1 text-sm text-red-500" role="alert">{error}</p>}
      </div>
    );
  }
);

Input.displayName = 'Input';
