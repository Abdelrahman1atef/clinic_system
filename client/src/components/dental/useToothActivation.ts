import type { KeyboardEvent, MouseEvent } from 'react';
import type { ChartSelectExtra } from './chartView';
import { stepInReadingOrder } from './teeth';

type Select = (additive: boolean, extra?: ChartSelectExtra) => void;

export interface ToothActivationOptions {
  /** 021 US8 (FR-049): Escape clears the chart's selection. */
  onClear?: () => void;
}

const STEPS: Record<string, 1 | -1 | 'first' | 'last'> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: 'first', End: 'last' };

/** The writing direction around the chart — the charts are always `dir="ltr"`, so in practice never right to left. */
const isRtl = (el: Element) => (el.closest('[dir]') as HTMLElement | null)?.dir === 'rtl';

/**
 * 021 US8 (FR-049, MVP v1.16 §10 rule 22): the arrows move the focus to the next or previous tooth of the chart in its
 * reading order (016 `readingOrderOf`), Home / End to the first / last. A chart is one `svg` whose teeth carry
 * `data-tooth-number`; arrows are swapped only where the chart itself is mirrored, which it never is.
 */
const moveFocus = (from: Element, key: string) => {
  const root = from.closest('svg');
  const current = Number(from.getAttribute('data-tooth-number'));
  if (!root || !Number.isFinite(current)) return false;
  let step = STEPS[key];
  if (isRtl(from) && (key === 'ArrowLeft' || key === 'ArrowRight')) step = step === 1 ? -1 : 1;
  const teeth = [...root.querySelectorAll<SVGElement>('[data-tooth-number][tabindex]')];
  const target = stepInReadingOrder(teeth.map((el) => Number(el.getAttribute('data-tooth-number'))), current, step);
  if (target !== null) teeth.find((el) => Number(el.getAttribute('data-tooth-number')) === target)?.focus();
  return true;
};

/**
 * Click / Enter / Space handlers shared by both chart styles (016 contracts/ui.md §1): Ctrl/Cmd makes the
 * selection additive, Shift adds `{ range: true }`. Without Shift no `extra` is passed, so Basic callers see
 * the same two-argument call as before. 021 US8: arrows and Home / End move between teeth, Escape clears.
 */
export function useToothActivation(onSelect: Select, options: ToothActivationOptions = {}) {
  const activate = (e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, extra?: ChartSelectExtra) => {
    const additive = e.ctrlKey || e.metaKey;
    const merged = e.shiftKey ? { ...extra, range: true } : extra;
    if (merged) onSelect(additive, merged);
    else onSelect(additive);
  };
  return {
    onClick: (e: MouseEvent<SVGGElement>) => activate(e),
    onKeyDown: (e: KeyboardEvent<SVGGElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate(e);
      } else if (e.key in STEPS) {
        if (moveFocus(e.currentTarget, e.key)) e.preventDefault();
      } else if (e.key === 'Escape' && options.onClear) {
        e.preventDefault();
        options.onClear();
      }
    },
    /** For a sub-target inside the tooth (a top-view surface): the same rules plus the clicked surface. */
    activateWith: activate,
  };
}
