import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { KeyboardEvent } from 'react';
import { useToothActivation } from '../../../components/dental/useToothActivation';
import { stepInReadingOrder } from '../../../components/dental/teeth';

const SVG = 'http://www.w3.org/2000/svg';

/** A chart-like DOM: an LTR wrapper (the chart is never mirrored) holding one svg with focusable teeth, in a shuffled order. */
const buildChart = (numbers: number[]) => {
  const wrapper = document.createElement('div');
  wrapper.dir = 'ltr';
  const svg = document.createElementNS(SVG, 'svg');
  for (const n of numbers) {
    const g = document.createElementNS(SVG, 'g');
    g.setAttribute('role', 'button');
    g.setAttribute('tabindex', '0');
    g.setAttribute('data-tooth-number', String(n));
    svg.appendChild(g);
  }
  wrapper.appendChild(svg);
  document.body.appendChild(wrapper);
  return { wrapper, tooth: (n: number) => svg.querySelector(`[data-tooth-number="${n}"]`) as SVGGElement };
};

const press = (key: string, target: SVGGElement, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'shiftKey', boolean>> = {}) => {
  const event = { key, currentTarget: target, target, preventDefault: vi.fn(), ctrlKey: false, metaKey: false, shiftKey: false, ...mods };
  return event as unknown as KeyboardEvent<SVGGElement> & { preventDefault: ReturnType<typeof vi.fn> };
};

/**
 * 021 US8 (FR-049, MVP v1.16 §10 rule 22, research R17): the chart is driven from the keyboard — the arrows move between
 * teeth in the chart's reading order (upper band left to right, then the lower band), Home/End jump, Enter/Space select
 * as before, Escape clears the selection. The chart stays LTR in Arabic, so the arrows are not swapped there.
 */
describe('useToothActivation — arrows and Escape', () => {
  // Reading order: upper permanent 1, 2, 3 (columns 0–2), then lower permanent 32, 31, 30 (columns 0–2).
  const NUMBERS = [30, 2, 32, 1, 31, 3];
  let chart: ReturnType<typeof buildChart>;

  beforeEach(() => {
    chart = buildChart(NUMBERS);
  });
  afterEach(() => {
    chart.wrapper.remove();
    document.documentElement.dir = 'ltr';
  });

  it('orders stored numbers the way the chart reads them', () => {
    expect(stepInReadingOrder(NUMBERS, 3, 1)).toBe(32);
    expect(stepInReadingOrder(NUMBERS, 32, -1)).toBe(3);
    expect(stepInReadingOrder(NUMBERS, 1, -1)).toBeNull();
    expect(stepInReadingOrder(NUMBERS, 30, 1)).toBeNull();
    expect(stepInReadingOrder(NUMBERS, 31, 'first')).toBe(1);
    expect(stepInReadingOrder(NUMBERS, 1, 'last')).toBe(30);
  });

  it('moves the focus to the next and previous tooth in reading order', () => {
    const { result } = renderHook(() => useToothActivation(vi.fn()));
    chart.tooth(2).focus();

    const right = press('ArrowRight', chart.tooth(2));
    result.current.onKeyDown(right);
    expect(right.preventDefault).toHaveBeenCalled();
    expect(document.activeElement).toBe(chart.tooth(3));

    result.current.onKeyDown(press('ArrowRight', chart.tooth(3)));
    expect(document.activeElement).toBe(chart.tooth(32));

    result.current.onKeyDown(press('ArrowLeft', chart.tooth(32)));
    expect(document.activeElement).toBe(chart.tooth(3));

    // ↓ and ↑ follow the same order.
    result.current.onKeyDown(press('ArrowDown', chart.tooth(3)));
    expect(document.activeElement).toBe(chart.tooth(32));
    result.current.onKeyDown(press('ArrowUp', chart.tooth(32)));
    expect(document.activeElement).toBe(chart.tooth(3));
  });

  it('stops at either end and jumps with Home and End', () => {
    const { result } = renderHook(() => useToothActivation(vi.fn()));
    chart.tooth(1).focus();
    result.current.onKeyDown(press('ArrowLeft', chart.tooth(1)));
    expect(document.activeElement).toBe(chart.tooth(1));

    result.current.onKeyDown(press('End', chart.tooth(1)));
    expect(document.activeElement).toBe(chart.tooth(30));
    result.current.onKeyDown(press('Home', chart.tooth(30)));
    expect(document.activeElement).toBe(chart.tooth(1));
  });

  it('keeps the arrows unswapped in Arabic — the chart itself is always left to right', () => {
    document.documentElement.dir = 'rtl';
    const { result } = renderHook(() => useToothActivation(vi.fn()));
    chart.tooth(2).focus();
    result.current.onKeyDown(press('ArrowRight', chart.tooth(2)));
    expect(document.activeElement).toBe(chart.tooth(3));
  });

  it('does not select while moving, and keeps Enter / Space selection with Ctrl and Shift as before', () => {
    const onSelect = vi.fn();
    const { result } = renderHook(() => useToothActivation(onSelect));
    result.current.onKeyDown(press('ArrowRight', chart.tooth(2)));
    expect(onSelect).not.toHaveBeenCalled();

    result.current.onKeyDown(press('Enter', chart.tooth(2)));
    expect(onSelect).toHaveBeenLastCalledWith(false);
    result.current.onKeyDown(press(' ', chart.tooth(2), { ctrlKey: true }));
    expect(onSelect).toHaveBeenLastCalledWith(true);
    result.current.onKeyDown(press('Enter', chart.tooth(2), { shiftKey: true }));
    expect(onSelect).toHaveBeenLastCalledWith(false, { range: true });
  });

  it('clears the selection with Escape', () => {
    const onClear = vi.fn();
    const { result } = renderHook(() => useToothActivation(vi.fn(), { onClear }));
    const escape = press('Escape', chart.tooth(2));
    result.current.onKeyDown(escape);
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(escape.preventDefault).toHaveBeenCalled();
  });

  it('leaves Escape alone when there is nothing to clear it with', () => {
    const { result } = renderHook(() => useToothActivation(vi.fn()));
    const escape = press('Escape', chart.tooth(2));
    result.current.onKeyDown(escape);
    expect(escape.preventDefault).not.toHaveBeenCalled();
  });
});
