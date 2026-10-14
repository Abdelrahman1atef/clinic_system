import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { Button } from './Button';
import { cn } from './cn';
import { IconWrapper, type IconWrapperVariant } from './IconWrapper';
import { useTopLayerHost } from './topLayer';

export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

export interface ToastOptions {
  variant: ToastVariant;
  message: string;
  /** Milliseconds before auto-dismiss (default 4000). */
  duration?: number;
  /** One optional action (e.g. Undo) rendered as a small ghost button after the message. */
  action?: { label: string; onClick: () => void };
}

interface ToastItem extends ToastOptions {
  id: number;
}

interface ToastContextValue {
  show: (options: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export const MAX_TOASTS = 5;
export const DEFAULT_TOAST_DURATION = 4000;

const iconFor: Record<ToastVariant, { icon: ReactNode; variant: IconWrapperVariant }> = {
  success: { icon: <CheckCircle2 />, variant: 'green' },
  error: { icon: <XCircle />, variant: 'neutral' },
  info: { icon: <Info />, variant: 'blue' },
  warning: { icon: <AlertTriangle />, variant: 'amber' },
};

const accentFor: Record<ToastVariant, string> = {
  success: 'border-s-success',
  error: 'border-s-danger',
  info: 'border-s-info',
  warning: 'border-s-warning',
};

/**
 * Toast notifications: a fixed region at the bottom-end corner (mirrors in RTL),
 * at most MAX_TOASTS visible (oldest dropped), auto-dismiss + click to dismiss,
 * announced politely to assistive technology. While a Modal is open the region is portalled into its
 * <dialog> (013 K2) — outside it, the top layer would cover the toasts and make them inert.
 */
export const ToastProvider = ({ children }: { children: ReactNode }) => {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const show = useCallback(
    ({ variant, message, duration = DEFAULT_TOAST_DURATION, action }: ToastOptions) => {
      const id = nextId.current++;
      setItems((prev) => {
        const next = [...prev, { id, variant, message, duration, action }];
        while (next.length > MAX_TOASTS) {
          const dropped = next.shift()!;
          const timer = timers.current.get(dropped.id);
          if (timer) clearTimeout(timer);
          timers.current.delete(dropped.id);
        }
        return next;
      });
      if (duration > 0) {
        timers.current.set(id, setTimeout(() => dismiss(id), duration));
      }
      return id;
    },
    [dismiss]
  );

  const value = useMemo(() => ({ show, dismiss }), [show, dismiss]);
  const host = useTopLayerHost();

  const region = (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-ds-5 end-ds-5 z-50 flex w-[360px] max-w-[calc(100vw-40px)] flex-col gap-ds-2"
    >
      {items.map((item) => (
        <div
          key={item.id}
          role="button"
          tabIndex={0}
          onClick={() => dismiss(item.id)}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' || e.key === ' ') dismiss(item.id);
          }}
          className={cn(
            'flex cursor-pointer items-start gap-ds-3 rounded-md border border-border border-s-4 bg-surface p-ds-4 shadow-lg',
            'motion-safe:animate-[toast-in_0.22s_var(--ease-ds)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            accentFor[item.variant]
          )}
          data-variant={item.variant}
        >
          <IconWrapper size="sm" variant={iconFor[item.variant].variant}>
            {iconFor[item.variant].icon}
          </IconWrapper>
          <p className="min-w-0 flex-1 text-md text-text">{item.message}</p>
          {item.action && (
            <Button
              variant="ghost"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                item.action!.onClick();
                dismiss(item.id);
              }}
            >
              {item.action.label}
            </Button>
          )}
        </div>
      ))}
    </div>
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {host ? createPortal(region, host) : region}
    </ToastContext.Provider>
  );
};

export const useToast = (): ToastContextValue => {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within a ToastProvider');
  return ctx;
};
