import { useEffect, useId, useRef, type MouseEvent, type ReactNode, type RefObject, type SyntheticEvent } from 'react';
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
  /** Element to focus when the dialog opens (defaults to the dialog itself). */
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
}

const sizes = { sm: 'max-w-[420px]', md: 'max-w-[560px]', lg: 'max-w-[760px]' };

/**
 * Dialog built on the native <dialog> element: focus containment, Escape and
 * focus restoration come from the platform; backdrop click and scroll lock are
 * handled here/in base.css. Only one Modal should be open at a time — stacking
 * is not supported (see spec edge cases).
 */
export const Modal = ({ open, onClose, title, footer, size = 'md', initialFocusRef, className = '', children }: ModalProps) => {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      (initialFocusRef?.current ?? dialog).focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, initialFocusRef]);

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

  // A click whose target is the dialog element itself landed on the backdrop.
  const handleClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.target === ref.current) onClose();
  };

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={handleCancel}
      onClick={handleClick}
      className={cn(
        'fixed inset-0 m-auto w-[calc(100%-40px)] rounded-lg border border-border bg-surface p-0 text-text shadow-lg',
        'open:flex open:flex-col motion-safe:open:animate-[toast-in_0.22s_var(--ease-ds)]',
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
      <div className="p-ds-6">{children}</div>
      {footer && <div className="flex justify-end gap-ds-2 border-t border-border px-ds-6 py-ds-4">{footer}</div>}
    </dialog>
  );
};
