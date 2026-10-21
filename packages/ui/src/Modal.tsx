import { useEffect, useId, useRef, type MouseEvent, type PointerEvent, type ReactNode, type RefObject, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { cn } from './cn';
import { Button } from './Button';
import { pushLayer } from './topLayer';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /** `sheet` (021 ui §3): a full-height panel on one side of the screen — drawers and side panels. */
  variant?: 'dialog' | 'sheet';
  /** Which side a sheet sits on (logical: mirrors in Arabic). Default `end`. */
  side?: 'start' | 'end';
  /** Element to focus when the dialog opens (defaults to the dialog itself). */
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
}

const sizes = { sm: 'max-w-[420px]', md: 'max-w-[560px]', lg: 'max-w-[760px]' };

const sheetSides = { start: 'start-0 end-auto border-e', end: 'end-0 start-auto border-s' };

/**
 * Dialog built on the native <dialog> element: focus containment and Escape come from the platform; backdrop
 * click and scroll lock are handled here/in base.css. Focus goes back to the element that opened it. Only one
 * Modal should be open at a time — stacking is not supported (see spec edge cases).
 */
export const Modal = ({
  open, onClose, title, footer, size = 'md', variant = 'dialog', side = 'end', initialFocusRef, className = '', children,
}: ModalProps) => {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const sheet = variant === 'sheet';

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      (initialFocusRef?.current ?? dialog).focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, initialFocusRef]);

  // The dialog leaves the page when it closes, so the platform's own focus restoration never runs: hand the focus
  // back to the opener, unless the user (or the caller) already put it somewhere else.
  useEffect(() => {
    if (!open) return;
    return () => {
      const opener = openerRef.current;
      const active = document.activeElement;
      if (opener?.isConnected && (!active || active === document.body)) opener.focus();
    };
  }, [open]);

  // 013 K2: while open, this dialog is the top layer — toasts portal into it so they stay visible and clickable.
  useEffect(() => {
    if (!open || !ref.current) return;
    return pushLayer(ref.current);
  }, [open]);

  // Escape → the browser fires "cancel"; keep our state in charge of closing. React hands a nested Modal's cancel
  // event to this handler too (the intake dialog opens inside the appointment dialog): only the dialog that fired
  // it closes.
  const handleCancel = (e: SyntheticEvent<HTMLDialogElement>) => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    onClose();
  };

  // Audit 2026-10-19 (AUD-09): where the press began. A text selection started in a field and released past the content
  // sends the click to the <dialog> itself (the common ancestor) — only a press that also began there is a backdrop click.
  const pressTarget = useRef<EventTarget | null>(null);
  const handlePress = (e: PointerEvent<HTMLDialogElement> | MouseEvent<HTMLDialogElement>) => {
    pressTarget.current = e.target;
  };

  // A click whose press and release both landed on the dialog element itself was on the backdrop.
  const handleClick = (e: MouseEvent<HTMLDialogElement>) => {
    const pressedBackdrop = pressTarget.current === ref.current;
    pressTarget.current = null;
    if (pressedBackdrop && e.target === ref.current) onClose();
  };

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      data-variant={variant}
      data-side={sheet ? side : undefined}
      onCancel={handleCancel}
      onPointerDown={handlePress}
      onMouseDown={handlePress}
      onClick={handleClick}
      className={cn(
        'fixed border-border bg-surface p-0 text-text open:flex open:flex-col',
        sheet
          ? cn('inset-y-0 m-0 h-full max-h-none w-full shadow-xl motion-safe:open:animate-[toast-in_0.22s_var(--ease-ds)]', sheetSides[side])
          : 'inset-0 m-auto w-[calc(100%-40px)] rounded-lg border shadow-lg motion-safe:open:animate-[toast-in_0.22s_var(--ease-ds)]',
        sizes[size],
        className
      )}
    >
      <div className="flex items-center justify-between gap-ds-3 border-b border-border px-ds-6 py-ds-5">
        <h2 id={titleId} className="m-0 text-lg font-semibold text-text">
          {title}
        </h2>
        <Button variant="ghost" size="sm" iconOnly aria-label={t('common.close')} onClick={onClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <div className={cn('p-ds-6', sheet && 'min-h-0 flex-1 overflow-y-auto')}>{children}</div>
      {footer && <div className="flex justify-end gap-ds-2 border-t border-border px-ds-6 py-ds-4">{footer}</div>}
    </dialog>
  );
};
