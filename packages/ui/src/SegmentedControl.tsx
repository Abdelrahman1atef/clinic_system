import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from './cn';
import { FormField, describedBy } from './FormField';

export interface SegmentedOption<V extends string = string> {
  value: V;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  /** Accessible name when the label is not plain text. */
  ariaLabel?: string;
}

export interface SegmentedControlProps<V extends string = string> {
  name: string;
  options: readonly SegmentedOption<V>[];
  value: V | null;
  onChange: (value: V | null) => void;
  label?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  /** Clicking the selected option again clears the choice (`null`). */
  allowDeselect?: boolean;
  /** Let the options flow onto more lines (role pills, document categories). */
  wrap?: boolean;
  /** Size the field wrapper to its options, for compact horizontal toolbars. */
  inline?: boolean;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  /** Name for the group when there is no visible label. */
  'aria-label'?: string;
}

const sizes = { sm: 'px-ds-3 py-[4px] text-sm', md: 'px-ds-4 py-[8px] text-md' } as const;

const isRtl = (el: HTMLElement) => (el.closest('[dir]') as HTMLElement | null)?.dir === 'rtl';

/**
 * 014 research R1 (audit pattern P2): one click for a short fixed choice. A radio group of buttons — one tab stop
 * (the selected option), Arrow keys move and select in reading order (mirrored in Arabic), Home/End jump.
 */
export function SegmentedControl<V extends string = string>({
  name,
  options,
  value,
  onChange,
  label,
  hint,
  error,
  required,
  allowDeselect = false,
  wrap = false,
  inline = false,
  disabled = false,
  size = 'sm',
  className,
  'aria-label': ariaLabel,
}: SegmentedControlProps<V>) {
  const labelId = useId();
  const groupId = `${name}-group`;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options.map((o, i) => (disabled || o.disabled ? -1 : i)).filter((i) => i >= 0);
  const selectedIndex = options.findIndex((o) => o.value === value);
  const tabStop = selectedIndex >= 0 && enabled.includes(selectedIndex) ? selectedIndex : (enabled[0] ?? -1);

  const choose = (index: number) => {
    const option = options[index];
    if (!option || disabled || option.disabled) return;
    onChange(option.value === value && allowDeselect ? null : option.value);
  };

  const move = (from: number, step: 1 | -1 | 'first' | 'last') => {
    if (enabled.length === 0) return;
    let target: number;
    if (step === 'first') target = enabled[0];
    else if (step === 'last') target = enabled[enabled.length - 1];
    else {
      const at = enabled.indexOf(from);
      target = enabled[(at + step + enabled.length) % enabled.length];
    }
    refs.current[target]?.focus();
    if (options[target].value !== value) onChange(options[target].value);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>, index: number) => {
    const rtl = isRtl(e.currentTarget);
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const backward = rtl ? 'ArrowRight' : 'ArrowLeft';
    const keys: Record<string, 1 | -1 | 'first' | 'last'> = { [forward]: 1, ArrowDown: 1, [backward]: -1, ArrowUp: -1, Home: 'first', End: 'last' };
    const step = keys[e.key];
    if (step === undefined) return;
    e.preventDefault();
    move(index, step);
  };

  return (
    <FormField htmlFor={groupId} hint={hint} error={error} inline={inline} className={className}>
      {label && (
        <span id={labelId} className="mb-[6px] block text-sm font-semibold text-text">
          {label}
          {required && (
            <span className="text-danger ms-1" aria-hidden="true">
              *
            </span>
          )}
        </span>
      )}
      <div
        id={groupId}
        role="radiogroup"
        aria-labelledby={label ? labelId : undefined}
        aria-label={label ? undefined : ariaLabel}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(groupId, hint, error)}
        aria-disabled={disabled || undefined}
        className={cn(
          'gap-[2px] rounded-sm border bg-surface p-[2px]',
          wrap ? 'flex flex-wrap' : 'inline-flex',
          error ? 'border-danger' : 'border-border'
        )}
      >
        {options.map((option, index) => {
          const checked = option.value === value;
          return (
            <button
              key={option.value}
              ref={(el) => {
                refs.current[index] = el;
              }}
              type="button"
              role="radio"
              name={name}
              aria-checked={checked}
              aria-label={option.ariaLabel}
              tabIndex={index === tabStop ? 0 : -1}
              disabled={disabled || option.disabled}
              onClick={() => choose(index)}
              onKeyDown={(e) => onKeyDown(e, index)}
              className={cn(
                'inline-flex items-center justify-center gap-ds-1 rounded-sm font-semibold leading-[1.35] transition duration-base ease-ds',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
                'disabled:cursor-not-allowed disabled:opacity-50',
                sizes[size],
                checked ? 'bg-primary text-on-primary' : 'text-text-secondary hover:bg-table-header hover:text-text'
              )}
            >
              {option.icon}
              {option.label}
            </button>
          );
        })}
      </div>
    </FormField>
  );
}
