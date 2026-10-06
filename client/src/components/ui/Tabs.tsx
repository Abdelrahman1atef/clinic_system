import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Badge } from './Badge';
import { cn } from './cn';

export interface TabItem<V extends string = string> {
  id: V;
  label: string;
  /** Shown as a small badge after the label (e.g. the number of visits). */
  count?: number;
  disabled?: boolean;
}

export interface TabsProps<V extends string = string> {
  /** Prefix of the tab and panel ids — the same value goes to each `TabPanel` as `tabsId`. */
  id: string;
  /** Accessible name of the tab list. */
  label: string;
  items: readonly TabItem<V>[];
  value: V;
  onChange: (id: V) => void;
  className?: string;
}

export interface TabPanelProps {
  tabsId: string;
  id: string;
  active: boolean;
  className?: string;
  children: ReactNode;
}

const tabDomId = (tabsId: string, id: string) => `${tabsId}-tab-${id}`;
const panelDomId = (tabsId: string, id: string) => `${tabsId}-panel-${id}`;

const isRtl = (el: HTMLElement) => (el.closest('[dir]') as HTMLElement | null)?.dir === 'rtl';

/**
 * 021 research R3: one view at a time. A WAI-ARIA tab list — one tab stop (the selected tab), Arrow keys move and
 * select in reading order (mirrored in Arabic), Home/End jump, disabled tabs are skipped. Scrolls sideways inside
 * itself when narrow. The panels are `TabPanel`s rendered by the caller.
 */
export function Tabs<V extends string = string>({ id, label, items, value, onChange, className }: TabsProps<V>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = items.map((item, i) => (item.disabled ? -1 : i)).filter((i) => i >= 0);
  const selectedIndex = items.findIndex((item) => item.id === value);
  const tabStop = enabled.includes(selectedIndex) ? selectedIndex : (enabled[0] ?? -1);

  const move = (from: number, step: 1 | -1 | 'first' | 'last') => {
    if (enabled.length === 0) return;
    let target: number;
    if (step === 'first') target = enabled[0];
    else if (step === 'last') target = enabled[enabled.length - 1];
    else target = enabled[(enabled.indexOf(from) + step + enabled.length) % enabled.length];
    refs.current[target]?.focus();
    if (items[target].id !== value) onChange(items[target].id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>, index: number) => {
    const rtl = isRtl(e.currentTarget);
    const keys: Record<string, 1 | -1 | 'first' | 'last'> = {
      [rtl ? 'ArrowLeft' : 'ArrowRight']: 1,
      [rtl ? 'ArrowRight' : 'ArrowLeft']: -1,
      Home: 'first',
      End: 'last',
    };
    const step = keys[e.key];
    if (step === undefined) return;
    e.preventDefault();
    move(index, step);
  };

  return (
    // Sideways scrolling only: `overflow-x: auto` alone makes `overflow-y` auto too, and nothing may reach past the strip's
    // box (a tab pulled over the border made it 1 px too tall — a stray vertical scrollbar).
    <div role="tablist" aria-label={label} className={cn('flex gap-ds-1 overflow-x-auto overflow-y-hidden border-b border-border', className)}>
      {items.map((item, index) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="tab"
            id={tabDomId(id, item.id)}
            aria-selected={selected}
            aria-controls={panelDomId(id, item.id)}
            tabIndex={index === tabStop ? 0 : -1}
            disabled={item.disabled}
            onClick={() => {
              if (!selected) onChange(item.id);
            }}
            onKeyDown={(e) => onKeyDown(e, index)}
            className={cn(
              'inline-flex shrink-0 items-center gap-ds-2 whitespace-nowrap border-b-2 px-ds-4 py-ds-2 text-md font-semibold leading-[1.35]',
              'transition duration-base ease-ds focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              'disabled:cursor-not-allowed disabled:opacity-50',
              selected ? 'border-primary text-primary-strong' : 'border-transparent text-text-secondary hover:border-border hover:text-text'
            )}
          >
            {item.label}
            {item.count !== undefined && (
              <Badge variant={selected ? 'primary' : 'neutral'} data-count>
                {item.count}
              </Badge>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The panel of one tab. It mounts its content the first time it is shown and keeps it mounted (hidden) afterwards,
 * so coming back to a tab is instant and nothing is fetched for a tab the user never opens.
 */
export function TabPanel({ tabsId, id, active, className, children }: TabPanelProps) {
  const [seen, setSeen] = useState(active);
  if (active && !seen) setSeen(true);

  return (
    <div role="tabpanel" id={panelDomId(tabsId, id)} aria-labelledby={tabDomId(tabsId, id)} hidden={!active} className={className}>
      {seen || active ? children : null}
    </div>
  );
}
