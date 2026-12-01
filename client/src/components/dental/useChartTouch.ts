import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

/** 021 US8 (FR-050, MVP v1.16 §10 rule 22, research R17): touch on the dental chart. Display only — nothing is stored. */
export const LONG_PRESS_MS = 500;
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 3;
/** A finger that travels further than this (px) is scrolling, not tapping. */
const MOVE_TOLERANCE = 10;

export const clampZoom = (scale: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));

/** The tooth a finger is on: its stored number, its element (`data-tooth-number`) and where it was touched. */
export interface ChartTouchTarget {
  toothNumber: number;
  element: Element;
  point: { x: number; y: number };
}

export interface ChartTouchOptions {
  /** A quick tap on a tooth — the compact tooth menu. The tap's click still selects the tooth. */
  onTap?: (target: ChartTouchTarget) => void;
  /** A finger held on a tooth — every action of the tooth. Its click is swallowed (never also a tap). */
  onLongPress?: (target: ChartTouchTarget) => void;
}

type PointerLike = Pick<PointerEvent<Element>, 'pointerId' | 'pointerType' | 'clientX' | 'clientY' | 'target'>;

const toothTargetOf = (e: PointerLike): ChartTouchTarget | null => {
  const element = e.target instanceof Element ? e.target.closest('[data-tooth-number][role="button"]') : null;
  const toothNumber = Number(element?.getAttribute('data-tooth-number'));
  return element && Number.isFinite(toothNumber) ? { toothNumber, element, point: { x: e.clientX, y: e.clientY } } : null;
};

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Pointer handlers for the element around the chart: one finger taps or long-presses a tooth (500 ms; moving more than a
 * few pixels cancels both), two fingers pinch the zoom between 50 % and 300 %. A mouse or pen keeps the ordinary click.
 * The chart scales with a CSS transform (`scale`); `reset` goes back to 100 %.
 */
export function useChartTouch({ onTap, onLongPress }: ChartTouchOptions = {}) {
  const [scale, setScale] = useState(1);
  const scaleRef = useRef(1);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const press = useRef<{ id: number; target: ChartTouchTarget; start: { x: number; y: number }; fired: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pinch = useRef<{ distance: number; scale: number } | null>(null);
  const swallowClick = useRef(false);
  const callbacks = useRef({ onTap, onLongPress });
  useEffect(() => {
    callbacks.current = { onTap, onLongPress };
  });

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);

  const zoomTo = (next: number) => {
    scaleRef.current = next;
    setScale(next);
  };

  const onPointerDown = (e: PointerLike) => {
    if (e.pointerType !== 'touch') return;
    // A new touch: a long press that ended without a click (some browsers send none) no longer swallows anything.
    if (pointers.current.size === 0) swallowClick.current = false;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      // A second finger: a pinch, never a tap or a long press.
      clearTimer();
      press.current = null;
      const [a, b] = [...pointers.current.values()];
      pinch.current = { distance: distance(a, b) || 1, scale: scaleRef.current };
      return;
    }
    if (pointers.current.size > 2) return;
    const target = toothTargetOf(e);
    if (!target) return;
    press.current = { id: e.pointerId, target, start: { x: e.clientX, y: e.clientY }, fired: false };
    clearTimer();
    timer.current = setTimeout(() => {
      const current = press.current;
      if (!current) return;
      current.fired = true;
      swallowClick.current = true;
      callbacks.current.onLongPress?.(current.target);
    }, LONG_PRESS_MS);
  };

  const onPointerMove = (e: PointerLike) => {
    if (e.pointerType !== 'touch' || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      zoomTo(clampZoom((pinch.current.scale * distance(a, b)) / pinch.current.distance));
      return;
    }
    const current = press.current;
    if (current && current.id === e.pointerId && !current.fired && distance(current.start, { x: e.clientX, y: e.clientY }) > MOVE_TOLERANCE) {
      clearTimer();
      press.current = null;
    }
  };

  const onPointerUp = (e: PointerLike) => {
    if (e.pointerType !== 'touch') return;
    pointers.current.delete(e.pointerId);
    if (pinch.current) {
      if (pointers.current.size === 0) pinch.current = null;
      return;
    }
    const current = press.current;
    press.current = null;
    clearTimer();
    if (current && current.id === e.pointerId && !current.fired) callbacks.current.onTap?.(current.target);
  };

  const onPointerCancel = (e: PointerLike) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) pinch.current = null;
    press.current = null;
    clearTimer();
  };

  /** The click a long press ends with is swallowed — the long press already opened every action. */
  const onClickCapture = (e: Pick<MouseEvent, 'preventDefault' | 'stopPropagation'>) => {
    if (!swallowClick.current) return;
    swallowClick.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  /** A finger held on the chart would also open the browser's own menu — not while a touch is on a tooth. */
  const onContextMenu = (e: Pick<MouseEvent, 'preventDefault'>) => {
    if (press.current || swallowClick.current) e.preventDefault();
  };

  const reset = useCallback(() => {
    scaleRef.current = 1;
    setScale(1);
  }, []);

  return {
    scale,
    zoomed: scale !== 1,
    reset,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onClickCapture, onContextMenu },
  };
}
