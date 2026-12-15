import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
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

interface ToastTimer {
  timeout: ReturnType<typeof setTimeout> | null;
  /** The bounded pause: a pointer or focus that never leaves delays the dismissal, it does not cancel it. */
  pauseTimeout: ReturnType<typeof setTimeout> | null;
  remaining: number;
  startedAt: number;
  hovered: boolean;
  focused: boolean;
  /** What held focus when focus moved inside the toast, so it can be given back when the toast dismisses under it. */
  returnFocus: HTMLElement | null;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export const MAX_TOASTS = 5;
export const DEFAULT_TOAST_DURATION = 4000;
/**
 * How long a hover or a focus may hold a toast open. Without a cap the pause has no end: the pointer that rests on a
 * toast keeps it alive, and the toast keeps its 360 px corner of the screen over whatever is beneath it - for a person
 * that is a button that does nothing until the mouse moves, and in the e2e suite it was a click retried 72 times over
 * 30 s (issue #31).
 */
export const MAX_PAUSE_MS = 10_000;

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
 * at most MAX_TOASTS visible (oldest dropped), auto-dismiss + explicit close button,
 * announced politely to assistive technology. While a Modal is open the region is portalled into its
 * <dialog> (013 K2) — outside it, the top layer would cover the toasts and make them inert.
 */
export const ToastProvider = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation();
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ToastTimer>());
  const nodes = useRef(new Map<number, HTMLElement>());

  // Auto-dismiss timers die with the provider — none may fire into an unmounted tree.
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) {
        if (timer.timeout) clearTimeout(timer.timeout);
        if (timer.pauseTimeout) clearTimeout(timer.pauseTimeout);
      }
      pending.clear();
    };
  }, []);

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer?.timeout) clearTimeout(timer.timeout);
    if (timer?.pauseTimeout) clearTimeout(timer.pauseTimeout);
    timers.current.delete(id);
    const node = nodes.current.get(id);
    nodes.current.delete(id);
    // A toast dismissed while focus is inside it drops the keyboard user to <body>. Give focus back to what held it
    // before the toast took it - the cap makes this reachable by design, since a focused toast is now dismissed under
    // the person rather than waiting for them to leave it.
    if (node && node.contains(document.activeElement) && timer?.returnFocus?.isConnected) timer.returnFocus.focus();
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pause = useCallback((id: number, reason: 'hovered' | 'focused') => {
    const timer = timers.current.get(id);
    if (!timer) return;
    timer[reason] = true;
    if (timer.timeout) {
      clearTimeout(timer.timeout);
      timer.timeout = null;
      timer.remaining = Math.max(0, timer.remaining - (Date.now() - timer.startedAt));
    }
    // The pause is bounded, whatever the pointer and the focus do next. This is the whole point: a toast that never
    // expires because the cursor happens to rest on it blocks everything under its box, and nothing on screen explains
    // why (issue #31). After the cap the toast dismisses under the pointer like any other.
    if (!timer.pauseTimeout) {
      timer.pauseTimeout = setTimeout(() => {
        timer.pauseTimeout = null;
        timer.hovered = false;
        timer.focused = false;
        if (timer.timeout) return;
        timer.startedAt = Date.now();
        timer.timeout = setTimeout(() => dismiss(id), timer.remaining);
      }, MAX_PAUSE_MS);
    }
  }, [dismiss]);

  const resume = useCallback((id: number, reason: 'hovered' | 'focused') => {
    const timer = timers.current.get(id);
    if (!timer) return;
    timer[reason] = false;
    if (timer.pauseTimeout) {
      clearTimeout(timer.pauseTimeout);
      timer.pauseTimeout = null;
    }
    if (timer.hovered || timer.focused || timer.timeout) return;
    timer.startedAt = Date.now();
    timer.timeout = setTimeout(() => dismiss(id), timer.remaining);
  }, [dismiss]);

  const show = useCallback(
    ({ variant, message, duration = DEFAULT_TOAST_DURATION, action }: ToastOptions) => {
      const id = nextId.current++;
      setItems((prev) => {
        const next = [...prev, { id, variant, message, duration, action }];
        while (next.length > MAX_TOASTS) {
          const dropped = next.shift()!;
          const timer = timers.current.get(dropped.id);
          if (timer?.timeout) clearTimeout(timer.timeout);
          timers.current.delete(dropped.id);
        }
        return next;
      });
      if (duration > 0) {
        timers.current.set(id, {
          timeout: setTimeout(() => dismiss(id), duration),
          pauseTimeout: null,
          remaining: duration,
          startedAt: Date.now(),
          hovered: false,
          focused: false,
          returnFocus: null,
        });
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
      data-app-chrome
      className="pointer-events-none fixed bottom-ds-5 end-ds-5 z-50 flex w-[360px] max-w-[calc(100vw-40px)] flex-col gap-ds-2"
    >
      {items.map((item) => (
        <div
          key={item.id}
          // Block body on purpose: `ref={(el) => nodes.current.set(item.id, el)}` returns the Map, and React 19 treats a
          // returned value from a ref callback as a cleanup function and calls it on unmount. This returns undefined.
          ref={(el) => {
            if (el) nodes.current.set(item.id, el);
            else nodes.current.delete(item.id);
          }}
          onMouseEnter={() => pause(item.id, 'hovered')}
          onMouseLeave={() => resume(item.id, 'hovered')}
          onFocusCapture={(e) => {
            const timer = timers.current.get(item.id);
            if (timer && !timer.focused) timer.returnFocus = (e.relatedTarget as HTMLElement | null) ?? timer.returnFocus;
            pause(item.id, 'focused');
          }}
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resume(item.id, 'focused');
          }}
          className={cn(
            'pointer-events-auto flex items-start gap-ds-3 rounded-md border border-border border-s-4 bg-surface p-ds-4 shadow-lg',
            'motion-safe:animate-[toast-in_0.22s_var(--ease-ds)]',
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
              onClick={() => {
                item.action!.onClick();
                dismiss(item.id);
              }}
            >
              {item.action.label}
            </Button>
          )}
          <Button variant="ghost" size="sm" iconOnly aria-label={t('common.close')} onClick={() => dismiss(item.id)}>
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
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
