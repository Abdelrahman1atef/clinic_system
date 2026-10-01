import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { cn } from './cn';
import { popoverPosition, type PopoverPlacement } from './popoverPosition';
import { useTopLayerHost } from './topLayer';

export type { PopoverPlacement } from './popoverPosition';

/** A place on the screen (viewport coordinates), e.g. where a tooth was tapped. */
export interface PopoverPoint {
  x: number;
  y: number;
}

export interface PopoverProps {
  open: boolean;
  onClose: () => void;
  /** The element the panel hangs from, or a point. */
  anchor: RefObject<HTMLElement | null> | PopoverPoint;
  /** Accessible name of the panel. */
  label: string;
  /** Logical side of the anchor; flips when there is no room. Default `bottom`. */
  placement?: PopoverPlacement;
  /** Keep Tab inside the panel (forms); off for menus and lists. */
  trapFocus?: boolean;
  className?: string;
  children: ReactNode;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const isPoint = (anchor: PopoverProps['anchor']): anchor is PopoverPoint => 'x' in anchor;

const isRtl = (el: HTMLElement | null) => ((el ?? document.documentElement).closest('[dir]') as HTMLElement | null)?.dir === 'rtl';

/**
 * 021 research R17: a small anchored panel (menus, quick actions, filters). Not modal — the page stays usable; it
 * closes on Escape or a press outside it and gives the focus back to its anchor. Like toasts (013 K2) it renders
 * into the top-most open `Modal`, because everything outside a modal dialog is inert and painted under its backdrop.
 */
export const Popover = ({ open, onClose, anchor, label, placement = 'bottom', trapFocus = false, className, children }: PopoverProps) => {
  const host = useTopLayerHost();
  const panelRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; placement: PopoverPlacement } | null>(null);

  const point = isPoint(anchor) ? anchor : null;
  const anchorRef = isPoint(anchor) ? null : anchor;
  const pointX = point?.x;
  const pointY = point?.y;

  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const panel = panelRef.current;
      const el = anchorRef?.current ?? null;
      if (!panel || (pointX === undefined && !el)) return;
      const box = pointX !== undefined && pointY !== undefined ? { left: pointX, right: pointX, top: pointY, bottom: pointY } : el!.getBoundingClientRect();
      const size = panel.getBoundingClientRect();
      const next = popoverPosition({
        anchor: box,
        size: { width: size.width, height: size.height },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        placement,
        rtl: isRtl(el),
      });
      setPosition((prev) => (prev && prev.left === next.left && prev.top === next.top && prev.placement === next.placement ? prev : next));
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, anchorRef, pointX, pointY, placement, host]);

  // Focus goes in on open and back to the anchor on close — unless the user already moved it somewhere else.
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const opener = anchorRef?.current ?? null;
    panel?.focus();
    return () => {
      const active = document.activeElement;
      if (opener?.isConnected && (!active || active === document.body || panel?.contains(active))) opener.focus();
    };
  }, [open, anchorRef, host]);

  useEffect(() => {
    if (!open) return;
    // Capture phase: one Escape closes one layer — cancelling the key also stops a Modal underneath from closing.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    const onPress = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || anchorRef?.current?.contains(target)) return;
      closeRef.current();
    };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('mousedown', onPress, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('mousedown', onPress, true);
    };
  }, [open, anchorRef]);

  const onTab = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!trapFocus || e.key !== 'Tab') return;
    const focusable = [...e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (focusable.length === 0) {
      e.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === e.currentTarget)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  if (!open) return null;

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      data-popover=""
      data-placement={position?.placement ?? placement}
      onKeyDown={onTab}
      style={{ left: position?.left ?? 0, top: position?.top ?? 0 }}
      className={cn(
        'fixed z-50 max-h-[calc(100vh-16px)] max-w-[calc(100vw-16px)] overflow-y-auto rounded-md border border-border bg-surface p-ds-3 text-text shadow-lg',
        'focus:outline-none motion-safe:animate-[toast-in_0.15s_var(--ease-ds)]',
        className
      )}
    >
      {children}
    </div>,
    host ?? document.body
  );
};
