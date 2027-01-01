import React, { useCallback, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from './cn';
import { FormField, describedBy } from './FormField';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  /** Field-level message rendered under the control (e.g. from ApiError.fieldErrors). */
  error?: string;
  /** A `type="password"` field with a *Show password* / *Hide password* button at its end. */
  revealable?: boolean;
}

/** Shared control styling (reference: .form-input / .form-select / .form-textarea). */
export const controlClasses =
  'block w-full rounded-sm border bg-surface px-[14px] py-[10px] text-md text-text placeholder:text-text-faint ' +
  'transition duration-base ease-ds focus:outline-none focus:ring-4 ' +
  'border-control-border focus:border-primary focus:ring-primary-light ' +
  'aria-invalid:border-danger aria-invalid:focus:ring-danger-bg disabled:opacity-60 disabled:bg-surface-subtle';

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ label, hint, error, className = '', required, id, name, onInput, revealable = false, type, ...props }, ref) => {
    const { t } = useTranslation();
    const inputId = id ?? name;
    const [shown, setShown] = useState(false);
    const reveal = revealable && type === 'password';
    const field = useRef<HTMLInputElement | null>(null);
    /** Where the person's caret and focus were when the toggle was pressed, so revealing the field does not move either. */
    const caret = useRef<{ start: number | null; end: number | null; focused: boolean } | null>(null);

    const setField = useCallback(
      (node: HTMLInputElement | null) => {
        field.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref) (ref as React.MutableRefObject<HTMLInputElement | null>).current = node;
      },
      [ref]
    );

    const toggle = () => {
      const node = field.current;
      if (node) caret.current = { start: node.selectionStart, end: node.selectionEnd, focused: document.activeElement === node };
      setShown((value) => !value);
    };

    // Swapping the input's type makes the browser rebuild its editing state; put the caret back where it was so typing continues in place.
    useLayoutEffect(() => {
      const node = field.current;
      const saved = caret.current;
      if (!reveal || !node || !saved) return;
      if (saved.focused) node.focus({ preventScroll: true });
      if (saved.start === null || saved.end === null) return;
      try {
        node.setSelectionRange(saved.start, saved.end);
      } catch {
        // A field whose type carries no selection keeps its own caret.
      }
    }, [shown, reveal]);

    const handleInvalid = (e: React.InvalidEvent<HTMLInputElement>) => {
      e.currentTarget.setCustomValidity(t('common.required_field'));
    };

    const handleInput = (e: React.FormEvent<HTMLInputElement>) => {
      e.currentTarget.setCustomValidity('');
      onInput?.(e as React.InputEvent<HTMLInputElement>);
    };

    const control = (
      <input
        ref={setField}
        id={inputId}
        name={name}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(inputId, hint, error)}
        onInvalid={handleInvalid}
        onInput={handleInput}
        className={cn(controlClasses, reveal && 'pe-[44px]', className)}
        type={reveal && shown ? 'text' : type}
        {...props}
      />
    );

    return (
      <FormField htmlFor={inputId} label={label} hint={hint} error={error} required={required}>
        {reveal ? (
          <div className="relative">
            {control}
            <button
              type="button"
              aria-label={t(shown ? 'ui.input.hide_password' : 'ui.input.show_password')}
              aria-pressed={shown}
              aria-controls={inputId}
              // A mouse press must not take the focus out of the field the person is typing in.
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggle}
              className="absolute inset-y-0 end-0 flex items-center rounded-sm px-ds-3 text-text-secondary transition duration-base ease-ds hover:text-text focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-light"
            >
              {shown ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
            </button>
          </div>
        ) : (
          control
        )}
      </FormField>
    );
  }
);

Input.displayName = 'Input';
