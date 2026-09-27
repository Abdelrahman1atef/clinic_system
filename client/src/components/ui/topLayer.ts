import { useSyncExternalStore } from 'react';

/**
 * Tracks the open modal <dialog> elements (013 research R4, K2).
 *
 * `showModal()` puts a dialog in the browser's top layer and makes everything outside it inert, so a toast
 * region rendered elsewhere is painted under the backdrop and cannot be clicked — no z-index can fix that.
 * `Modal` registers its dialog here while open; `ToastProvider` portals its region into the top-most one.
 */
const stack: HTMLElement[] = [];
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

/** Registers an open dialog as the current top layer; returns the unregister function. */
export const pushLayer = (el: HTMLElement): (() => void) => {
  stack.push(el);
  emit();
  return () => {
    const i = stack.lastIndexOf(el);
    if (i >= 0) stack.splice(i, 1);
    emit();
  };
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const current = () => stack.at(-1) ?? null;

/** The element toasts should render into — the top-most open dialog, or null for the page itself. */
export const useTopLayerHost = (): HTMLElement | null => useSyncExternalStore(subscribe, current, () => null);
