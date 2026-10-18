import { useId } from 'react';
import { cn } from './cn';

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  name?: string;
  disabled?: boolean;
  className?: string;
  /** Accessible name when no visible label is rendered (e.g. matrix cells). */
  'aria-label'?: string;
}

// Switch built on a native checkbox (reference: .form-toggle). Space toggles; the thumb slides logically.
export const Toggle = ({ checked, onChange, label, name, disabled, className = '', 'aria-label': ariaLabel }: ToggleProps) => {
  // The checkbox sits inside its <label>; some browsers then name it by its value ("on") — the visible text names it explicitly.
  const labelId = useId();
  const labelledBy = label && !ariaLabel ? labelId : undefined;
  return (
    // `relative` contains the sr-only (absolutely positioned) input; without it the input anchors to <body>
    // at its in-flow position inside the scrolling shell and stretches the document (a second, blank window scroll).
    <label className={cn('relative inline-flex select-none items-center gap-ds-2', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer', className)}>
      <input
        type="checkbox"
        name={name}
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          if (!disabled) onChange(e.target.checked);
        }}
      />
      <span
        aria-hidden="true"
        className={cn(
          'relative h-[22px] w-10 shrink-0 rounded-pill bg-control-border transition-colors duration-base ease-ds',
          'peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2',
          'after:absolute after:top-[3px] after:h-4 after:w-4 after:rounded-full after:bg-surface after:transition-transform after:duration-base after:ease-ds',
          'after:start-[3px] peer-checked:after:translate-x-[18px] rtl:peer-checked:after:-translate-x-[18px]'
        )}
      />
      {label && (
        <span id={labelId} className="text-md text-text">
          {label}
        </span>
      )}
    </label>
  );
};
