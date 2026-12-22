import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from './cn';
import { Popover, type PopoverPoint } from './Popover';

/** One command in the menu. The caller supplies the words; this component supplies the behaviour. */
export interface ContextMenuItem {
  id: string;
  label: string;
  /** Shown beside the label, e.g. `Ctrl+C`, so the keys are learned where they are used. */
  shortcut?: string;
  disabled?: boolean;
  /** Draw a rule above this item - the editing commands above, the table commands below. */
  separatorBefore?: boolean;
}

export interface ContextMenuProps {
  open: boolean;
  /** Where the press happened, in viewport coordinates. */
  at: PopoverPoint | null;
  items: ContextMenuItem[];
  /** The menu's accessible name. */
  label: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  className?: string;
}

/**
 * Owner 2026-12-22: the right-click menu, drawn by the app rather than by the operating system, so it matches the rest of the product and can be
 * checked by a test that can see it.
 *
 * It is a list of commands over a point: arrows move the highlight, Home and End go to the ends, Enter or Space runs the highlighted command,
 * Escape closes and runs nothing, and a press anywhere else closes it too. The mouse is optional - hovering moves the highlight, clicking runs the
 * item - and the whole thing is operable without it, which is what the tests hold.
 *
 * It builds on `Popover`: the point anchor, the flip when there is no room at the edge, the top-layer host inside a modal, Escape and the press
 * outside are all already there and are the same rules every other panel in the product follows.
 */
export const ContextMenu = ({ open, at, items, label, onSelect, onClose, className = '' }: ContextMenuProps) => {
  const listRef = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);

  const enabled = useMemo(() => items.filter((item) => item.disabled !== true), [items]);

  // Every opening starts on the first command, not on nothing: a menu with no highlight runs nothing when Enter is pressed, and a person who opened
  // it with the keyboard has no way to tell whether it is listening.
  useEffect(() => {
    if (!open) return;
    setActiveId(enabled.length > 0 ? enabled[0].id : null);
  }, [open, enabled]);

  const activeIndex = useMemo(() => enabled.findIndex((item) => item.id === activeId), [enabled, activeId]);

  const move = useCallback(
    (delta: number) => {
      if (enabled.length === 0) return;
      const from = activeIndex === -1 ? (delta > 0 ? -1 : 0) : activeIndex;
      const next = (from + delta + enabled.length) % enabled.length;
      setActiveId(enabled[next].id);
    },
    [enabled, activeIndex],
  );

  const run = useCallback(
    (id: string | null) => {
      if (id === null) return;
      onClose();
      onSelect(id);
    },
    [onClose, onSelect],
  );

  // On the document, in the capture phase, because the panel that has focus is the Popover's and keys never reach this component's own subtree.
  // Escape is deliberately absent: the Popover owns it, and a second handler would close the menu twice.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault();
          move(1);
          break;
        case 'ArrowUp':
          event.preventDefault();
          move(-1);
          break;
        case 'Home':
          event.preventDefault();
          if (enabled.length > 0) setActiveId(enabled[0].id);
          break;
        case 'End':
          event.preventDefault();
          if (enabled.length > 0) setActiveId(enabled[enabled.length - 1].id);
          break;
        case 'Enter':
        case ' ':
          event.preventDefault();
          run(activeId);
          break;
        case 'Tab':
          // A menu is not a place to tab into: Tab leaves it, the way it leaves any other menu on this machine.
          event.preventDefault();
          onClose();
          break;
        default:
          break;
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open, enabled, move, run, activeId, onClose]);

  if (!open || at === null) return null;

  return (
    <Popover open={open} onClose={onClose} anchor={at} label={label} placement="bottom">
      <div
        ref={listRef}
        role="menu"
        aria-label={label}
        aria-orientation="vertical"
        className={cn('min-w-[180px] py-ds-1 motion-safe:animate-[toast-in_120ms_var(--ease-ds)]', className)}
      >
        {items.map((item) => {
          const disabled = item.disabled === true;
          const active = item.id === activeId && !disabled;
          return (
            <div key={item.id}>
              {item.separatorBefore === true && <div role="separator" className="my-ds-1 h-px bg-border" />}
              <button
                type="button"
                role="menuitem"
                // Not a tab stop: the menu is one focus target and the arrows move inside it. `aria-keyshortcuts` is what a screen reader reads
                // for the key beside the label.
                tabIndex={-1}
                aria-disabled={disabled}
                aria-keyshortcuts={item.shortcut}
                data-active={active ? '' : undefined}
                onMouseEnter={() => {
                  if (!disabled) setActiveId(item.id);
                }}
                onClick={() => {
                  if (!disabled) run(item.id);
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-ds-4 rounded-sm px-ds-2 py-ds-1 text-start text-sm',
                  // The app's own accent, not the neutral one: a highlighted command should look like the selected row in a list or a table, which is
                  // what `primary-soft` is everywhere else in this design system.
                  active ? 'bg-primary-soft text-primary-strong' : 'text-text',
                  disabled ? 'cursor-default opacity-50' : 'cursor-pointer',
                )}
              >
                <span>{item.label}</span>
                {item.shortcut !== undefined && <span className="text-xs text-muted" aria-hidden="true">{item.shortcut}</span>}
              </button>
            </div>
          );
        })}
      </div>
    </Popover>
  );
};
