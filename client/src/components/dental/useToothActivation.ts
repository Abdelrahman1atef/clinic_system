import type { KeyboardEvent, MouseEvent } from 'react';
import type { ChartSelectExtra } from './chartView';

type Select = (additive: boolean, extra?: ChartSelectExtra) => void;

/**
 * Click / Enter / Space handlers shared by both chart styles (016 contracts/ui.md §1): Ctrl/Cmd makes the
 * selection additive, Shift adds `{ range: true }`. Without Shift no `extra` is passed, so Basic callers see
 * the same two-argument call as before.
 */
export function useToothActivation(onSelect: Select) {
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
      }
    },
    /** For a sub-target inside the tooth (a top-view surface): the same rules plus the clicked surface. */
    activateWith: activate,
  };
}
