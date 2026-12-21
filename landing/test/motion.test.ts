import { afterEach, describe, expect, it, vi } from 'vitest';
import { RISE, play, reducedMotion, stagger, withViewTransition, zoomViewBox } from '../src/islands/motion';

/** 033 (T008; LANDING §4, §15): motion never holds the journey up — reduced motion or no API settles at once. */
const prefersReduced = (reduce: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') ? reduce : false, media: query, addEventListener() {}, removeEventListener() {} }));

const svg = () => document.createElementNS('http://www.w3.org/2000/svg', 'svg') as SVGSVGElement;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('motion', () => {
  it('counts as reduced without matchMedia, and follows the preference otherwise', () => {
    // jsdom 31 provides `matchMedia` where 26 did not, so "without matchMedia" has to be said rather than assumed: the case is about a browser that has
    // no such API at all, and the environment now having one would otherwise make this pass for the wrong reason - or, as it did, fail.
    vi.stubGlobal('matchMedia', undefined);
    expect(reducedMotion()).toBe(true);
    prefersReduced(false);
    expect(reducedMotion()).toBe(false);
    prefersReduced(true);
    expect(reducedMotion()).toBe(true);
  });

  it('resolves at once with reduced motion, without animating', async () => {
    prefersReduced(true);
    const el = document.createElement('div');
    const animate = vi.fn();
    (el as unknown as { animate: unknown }).animate = animate;
    await play(el, RISE);
    await stagger([el, el], RISE);
    expect(animate).not.toHaveBeenCalled();
  });

  it('plays keyframes with the scene timing, and staggers the delays', async () => {
    prefersReduced(false);
    const calls: KeyframeAnimationOptions[] = [];
    const el = document.createElement('div');
    (el as unknown as { animate: unknown }).animate = (_frames: Keyframe[], options: KeyframeAnimationOptions) => {
      calls.push(options);
      return { finished: Promise.resolve() };
    };
    await stagger([el, el, el], RISE, 100);
    expect(calls.map((c) => c.delay)).toEqual([0, 100, 200]);
    expect(calls[0]).toMatchObject({ duration: 560, fill: 'both' });
  });

  it('lands the viewBox on the target — at once when reduced, after the frames otherwise', async () => {
    prefersReduced(true);
    const a = svg();
    await zoomViewBox(a, [0, 0, 400, 800], [100, 0, 200, 260]);
    expect(a.getAttribute('viewBox')).toBe('100 0 200 260');

    prefersReduced(false);
    let now = 0;
    vi.stubGlobal('performance', { now: () => now });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      now += 100;
      queueMicrotask(() => cb(now));
      return 1;
    });
    const b = svg();
    await zoomViewBox(b, [0, 0, 400, 800], [100, 0, 200, 260], 500);
    expect(b.getAttribute('viewBox')).toBe('100 0 200 260');
  });

  it('runs a change directly without View Transitions, and inside one when the browser has it', async () => {
    const change = vi.fn();
    await withViewTransition(change);
    expect(change).toHaveBeenCalledTimes(1);

    prefersReduced(false);
    const start = vi.fn((cb: () => void) => {
      cb();
      return { finished: Promise.resolve() };
    });
    (document as unknown as { startViewTransition?: unknown }).startViewTransition = start;
    try {
      await withViewTransition(change);
      expect(start).toHaveBeenCalledTimes(1);
      expect(change).toHaveBeenCalledTimes(2);
    } finally {
      delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
    }
  });
});
