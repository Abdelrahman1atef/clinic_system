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
  /** 024: options sharing a group are shown under it (`<optgroup>`, in the order the groups first appear). */
  group?: string;
}

/** Consecutive runs of options by `group` (options without one stay at the top level). */
const groupsOf = (options: SelectOption[]) => {
  const runs: { group?: string; options: SelectOption[] }[] = [];
  for (const option of options) {
    const last = runs[runs.length - 1];
    if (last && last.group === option.group) last.options.push(option);
    else runs.push({ group: option.group, options: [option] });
  }
  return runs;
};

const renderOption = (option: SelectOption) => (
  <option key={option.value} value={option.value}>
    {option.label}
  </option>
);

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
            {groupsOf(options).map((run, index) =>
              run.group ? (
                <optgroup key={`${run.group}-${index}`} label={run.group}>
                  {run.options.map(renderOption)}
                </optgroup>
              ) : (
                run.options.map(renderOption)
              )
            )}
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
