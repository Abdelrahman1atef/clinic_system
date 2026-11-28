import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { LONG_PRESS_MS, MAX_ZOOM, MIN_ZOOM, clampZoom, useChartTouch } from '../../../components/dental/useChartTouch';

const SVG = 'http://www.w3.org/2000/svg';

/** One tooth target (`data-tooth-number`) with a child shape, as the charts draw them. */
const toothElement = (n: number) => {
  const g = document.createElementNS(SVG, 'g');
  g.setAttribute('data-tooth-number', String(n));
  g.setAttribute('role', 'button');
  const path = document.createElementNS(SVG, 'path');
  g.appendChild(path);
  document.body.appendChild(g);
  return { g, path };
};

type Pointer = { pointerId: number; pointerType: string; clientX: number; clientY: number; target: Element };
const pointer = (over: Partial<Pointer> & { target: Element }): Pointer => ({ pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10, ...over });
// The hook reads only these fields; the casts keep React's event types out of the way.
const ev = (p: Pointer) => p as never;

/**
 * 021 US8 (FR-050, MVP v1.16 §10 rule 22, research R17): touch on the chart — a tap opens the tooth's quick actions, a long
 * press (500 ms) opens every action and never also counts as a tap (its click is swallowed), two fingers zoom between 50 %
 * and 300 %, and the zoom resets. A mouse keeps the ordinary click.
 */
describe('useChartTouch', () => {
  let tooth: ReturnType<typeof toothElement>;

  beforeEach(() => {
    vi.useFakeTimers();
    tooth = toothElement(14);
  });
  afterEach(() => {
    vi.useRealTimers();
    tooth.g.remove();
  });

  it('clamps the zoom to 0.5–3', () => {
    expect([MIN_ZOOM, MAX_ZOOM, LONG_PRESS_MS]).toEqual([0.5, 3, 500]);
    expect(clampZoom(0.1)).toBe(0.5);
    expect(clampZoom(1.25)).toBe(1.25);
    expect(clampZoom(7)).toBe(3);
  });

  it('a quick tap on a tooth opens its quick actions, with the tooth and where it was touched', () => {
    const onTap = vi.fn();
    const onLongPress = vi.fn();
    const { result } = renderHook(() => useChartTouch({ onTap, onLongPress }));
    act(() => result.current.handlers.onPointerDown(ev(pointer({ target: tooth.path, clientX: 40, clientY: 60 }))));
    act(() => vi.advanceTimersByTime(200));
    act(() => result.current.handlers.onPointerUp(ev(pointer({ target: tooth.path, clientX: 41, clientY: 61 }))));
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(onTap).toHaveBeenCalledWith({ toothNumber: 14, element: tooth.g, point: { x: 40, y: 60 } });
    expect(onLongPress).not.toHaveBeenCalled();

    // The click that follows a tap still selects the tooth.
    const click = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    result.current.handlers.onClickCapture(click as never);
    expect(click.stopPropagation).not.toHaveBeenCalled();
  });

  it('a long press opens every action and is never also a tap — its click is swallowed', () => {
    const onTap = vi.fn();
    const onLongPress = vi.fn();
    const { result } = renderHook(() => useChartTouch({ onTap, onLongPress }));
    act(() => result.current.handlers.onPointerDown(ev(pointer({ target: tooth.path }))));
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
    expect(onLongPress).toHaveBeenCalledWith({ toothNumber: 14, element: tooth.g, point: { x: 10, y: 10 } });
    act(() => result.current.handlers.onPointerUp(ev(pointer({ target: tooth.path }))));
    expect(onTap).not.toHaveBeenCalled();

    const click = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    result.current.handlers.onClickCapture(click as never);
    expect(click.stopPropagation).toHaveBeenCalled();
    expect(click.preventDefault).toHaveBeenCalled();
    // Only that one click.
    const next = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    result.current.handlers.onClickCapture(next as never);
    expect(next.stopPropagation).not.toHaveBeenCalled();
  });

  it('a finger that moves (a scroll) is neither a tap nor a long press', () => {
    const onTap = vi.fn();
    const onLongPress = vi.fn();
    const { result } = renderHook(() => useChartTouch({ onTap, onLongPress }));
    act(() => result.current.handlers.onPointerDown(ev(pointer({ target: tooth.path }))));
    act(() => result.current.handlers.onPointerMove(ev(pointer({ target: tooth.path, clientY: 40 }))));
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
    act(() => result.current.handlers.onPointerUp(ev(pointer({ target: tooth.path, clientY: 40 }))));
    expect(onTap).not.toHaveBeenCalled();
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('ignores the mouse and a touch outside any tooth', () => {
    const onTap = vi.fn();
    const onLongPress = vi.fn();
    const { result } = renderHook(() => useChartTouch({ onTap, onLongPress }));
    act(() => result.current.handlers.onPointerDown(ev(pointer({ target: tooth.path, pointerType: 'mouse' }))));
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
    act(() => result.current.handlers.onPointerUp(ev(pointer({ target: tooth.path, pointerType: 'mouse' }))));

    const outside = document.createElement('div');
    act(() => result.current.handlers.onPointerDown(ev(pointer({ target: outside }))));
    act(() => result.current.handlers.onPointerUp(ev(pointer({ target: outside }))));
    expect(onTap).not.toHaveBeenCalled();
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('two fingers zoom between 50 % and 300 %, cancel the tap, and the zoom resets', () => {
    const onTap = vi.fn();
    const { result } = renderHook(() => useChartTouch({ onTap }));
    expect(result.current.scale).toBe(1);
    expect(result.current.zoomed).toBe(false);

    act(() => result.current.handlers.onPointerDown(ev(pointer({ pointerId: 1, target: tooth.path, clientX: 0, clientY: 0 }))));
    act(() => result.current.handlers.onPointerDown(ev(pointer({ pointerId: 2, target: tooth.path, clientX: 100, clientY: 0 }))));
    act(() => result.current.handlers.onPointerMove(ev(pointer({ pointerId: 2, target: tooth.path, clientX: 200, clientY: 0 }))));
    expect(result.current.scale).toBe(2);
    expect(result.current.zoomed).toBe(true);

    act(() => result.current.handlers.onPointerMove(ev(pointer({ pointerId: 2, target: tooth.path, clientX: 500, clientY: 0 }))));
    expect(result.current.scale).toBe(3);
    act(() => result.current.handlers.onPointerMove(ev(pointer({ pointerId: 2, target: tooth.path, clientX: 10, clientY: 0 }))));
    expect(result.current.scale).toBe(0.5);

    act(() => result.current.handlers.onPointerUp(ev(pointer({ pointerId: 2, target: tooth.path, clientX: 10, clientY: 0 }))));
    act(() => result.current.handlers.onPointerUp(ev(pointer({ pointerId: 1, target: tooth.path, clientX: 0, clientY: 0 }))));
    expect(onTap).not.toHaveBeenCalled();

    act(() => result.current.reset());
    expect(result.current.scale).toBe(1);
    expect(result.current.zoomed).toBe(false);
  });
});
