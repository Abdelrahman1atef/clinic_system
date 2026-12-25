import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { cn } from './cn';
import { Button } from './Button';
import { pushLayer } from './topLayer';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  /** Disable the generic discard prompt when dialog edits are persisted immediately. */
  confirmClose?: boolean;
  title: string;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** `sheet` (021 ui §3): a full-height panel on one side of the screen — drawers and side panels. */
  variant?: 'dialog' | 'sheet';
  /** Which side a sheet sits on (logical: mirrors in Arabic). Default `end`. */
  side?: 'start' | 'end';
  /** Element to focus when the dialog opens (defaults to the dialog itself). */
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
}

// `xl` is for a dialog whose content is a page rather than a form: the print preview (#448), where 760 px shows an invoice at half size.
const sizes = { sm: 'max-w-[420px]', md: 'max-w-[560px]', lg: 'max-w-[760px]', xl: 'max-w-[min(1200px,calc(100vw-4rem))]' };

const sheetSides = { start: 'start-0 end-auto border-e', end: 'end-0 start-auto border-s' };

/** Owner 2026-10-23: typing in these never counts as an unsaved change (a search box, a search-as-you-type picker). */
const isSearchField = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  ((target instanceof HTMLInputElement && target.type === 'search') || target.getAttribute('role') === 'combobox' || !!target.closest('[data-discard-safe]'));

/**
 * Dialog built on the native <dialog> element: focus containment and Escape come from the platform; scroll lock is in
 * base.css. Focus goes back to the element that opened it. Only one Modal should be open at a time — stacking is not
 * supported (see spec edge cases).
 *
 * Owner 2026-10-23: a click outside never closes a dialog, and once something was typed or changed in it, Escape and the
 * close button ask first ("your changes will be lost" — *Keep editing* / *Discard*). A submitted form counts as saved.
 * The dialog's own buttons (*Cancel*, *Save*) close it as before.
 */
export const Modal = ({
  open, onClose, title, footer, size = 'md', variant = 'dialog', side = 'end', initialFocusRef, className = '', confirmClose = true, children,
}: ModalProps) => {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const sheet = variant === 'sheet';
  const [edited, setEdited] = useState(false);
  const [confirming, setConfirming] = useState(false);

  // Every opening starts clean.
  useEffect(() => {
    if (!open) return;
    setEdited(false);
    setConfirming(false);
  }, [open]);

  useEffect(() => {
    if (confirming) keepRef.current?.focus();
  }, [confirming]);

  /** Escape and the close button: straight away when nothing was changed, else after the warning. */
  const requestClose = () => {
    if (edited && confirmClose) setConfirming(true);
    else onClose();
  };

  // Changes inside a dialog opened in this one (the intake inside the appointment) belong to that dialog.
  const ownEvent = (e: SyntheticEvent) => (e.target as Element | null)?.closest?.('dialog') === ref.current;
  const markEdited = (e: SyntheticEvent) => {
    if (ownEvent(e) && !isSearchField(e.target)) setEdited(true);
  };
  const markSaved = (e: SyntheticEvent) => {
    if (ownEvent(e)) setEdited(false);
  };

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
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    return pushLayer(ref.current);
  }, [open]);

  // Escape → the browser fires "cancel"; keep our state in charge of closing. React hands a nested Modal's cancel
  // event to this handler too (the intake dialog opens inside the appointment dialog): only the dialog that fired
  // it closes.
  const handleCancel = (e: SyntheticEvent<HTMLDialogElement>) => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    // A second Escape while the warning shows keeps editing.
    if (confirming) setConfirming(false);
    else requestClose();
  };

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      data-variant={variant}
      data-side={sheet ? side : undefined}
      onCancel={handleCancel}
      // `onChange` only: React raises it for typing, selects and checkboxes alike. An `onInput` listener here made React restore a
      // controlled select between the browser's `input` and `change` events, so the new option never reached its own handler.
      onChange={markEdited}
      onSubmit={markSaved}
      // 079 (owner walk 2026-12-25): centred by `margin: auto` with `inset-0`, never by a transform. A transformed element is the containing
      // block for `position: fixed`, and every menu a dialog opens is portaled INTO the dialog itself (`Popover.tsx:42,137`) carrying viewport
      // coordinates - so the `-translate-y-1/2` centre displaced those panels by the dialog's own origin, away from the button they hang from and
      // sometimes past the edge of the window: a button that does nothing. A modal dialog is centred by its own margins for free.
      className={cn(
        'fixed border-border bg-surface p-0 text-text open:flex open:flex-col',
        sheet
          ? cn('inset-y-0 m-0 h-full max-h-none w-full shadow-xl motion-safe:open:animate-[toast-in_0.22s_var(--ease-ds)]', sheetSides[side])
          : 'inset-0 m-auto w-[calc(100%-40px)] rounded-lg border shadow-lg motion-safe:open:animate-[toast-in_0.22s_var(--ease-ds)]',
        sizes[size],
        !sheet && 'h-auto max-h-[calc(100dvh-2rem)]',
        className
      )}
    >
      <div className="flex items-center justify-between gap-ds-3 border-b border-border px-ds-6 py-ds-5">
        <h2 id={titleId} className="m-0 text-lg font-semibold text-text">
          {title}
        </h2>
        <Button variant="ghost" size="sm" iconOnly aria-label={t('common.close')} onClick={requestClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      {confirming && (
        <div role="alertdialog" aria-label={t('ui.modal.discard_message')} className="flex flex-wrap items-center gap-ds-3 border-b border-border bg-warning-bg px-ds-6 py-ds-3" data-testid="modal-discard">
          <p className="m-0 flex-1 text-sm font-medium text-warning-text">{t('ui.modal.discard_message')}</p>
          <Button ref={keepRef} variant="secondary" size="sm" onClick={() => setConfirming(false)}>
            {t('ui.modal.keep_editing')}
          </Button>
          <Button variant="danger" size="sm" onClick={onClose}>
            {t('ui.modal.discard')}
          </Button>
        </div>
      )}
      <div className={cn('p-ds-6', 'min-h-0 flex-1 overflow-y-auto')}>{children}</div>
      {footer && <div className="flex justify-end gap-ds-2 border-t border-border px-ds-6 py-ds-4">{footer}</div>}
    </dialog>
  );
};
