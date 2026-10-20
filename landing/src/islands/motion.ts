/**
 * 033 (LANDING §4 motion, §15; MVP v1.28 G27–G31): the journey's motion — the Web Animations API and View Transitions,
 * no animation library. Every helper settles on its final state at once when the visitor prefers reduced motion, the
 * browser lacks the API, or the element is gone, so the journey never waits on an animation to be usable.
 */
export const SCENE_MS = 560;
export const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

export const reducedMotion = (): boolean =>
  typeof window === 'undefined' || typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Plays keyframes on an element and resolves when done (or at once with reduced motion / no WAAPI). */
export const play = async (el: Element | null | undefined, frames: Keyframe[], options: KeyframeAnimationOptions = {}): Promise<void> => {
  if (!el || reducedMotion() || typeof (el as HTMLElement).animate !== 'function') return;
  const animation = (el as HTMLElement).animate(frames, { duration: SCENE_MS, easing: EASE, fill: 'both', ...options });
  try {
    await animation.finished;
  } catch {
    /* cancelled — the final state is applied by the caller's render */
  }
};

/** Plays the same keyframes on several elements, each `gap` ms after the previous one; resolves when the last ends. */
export const stagger = async (els: ReadonlyArray<Element | null>, frames: Keyframe[], gap = 120, options: KeyframeAnimationOptions = {}): Promise<void> => {
  if (reducedMotion()) return;
  await Promise.all(els.map((el, i) => play(el, frames, { ...options, delay: (options.delay as number | undefined ?? 0) + i * gap })));
};

export type ViewBox = readonly [number, number, number, number];

/** Animates an SVG's viewBox from one box to another (a camera zoom), resolving when it lands. */
export const zoomViewBox = (svg: SVGSVGElement | null, from: ViewBox, to: ViewBox, duration = SCENE_MS): Promise<void> =>
  new Promise((resolve) => {
    const set = (box: ViewBox) => svg?.setAttribute('viewBox', box.map((v) => Math.round(v * 100) / 100).join(' '));
    if (!svg || reducedMotion() || typeof requestAnimationFrame !== 'function') {
      set(to);
      resolve();
      return;
    }
    const start = performance.now();
    // The same curve as EASE, approximated for per-frame interpolation.
    const ease = (x: number) => 1 - Math.pow(1 - x, 3);
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const k = ease(p);
      set(from.map((v, i) => v + (to[i] - v) * k) as unknown as ViewBox);
      if (p < 1) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });

/** Runs a state change inside a View Transition when the browser has one; otherwise just runs it. */
export const withViewTransition = async (change: () => void | Promise<void>): Promise<void> => {
  const doc = typeof document === 'undefined' ? null : (document as Document & { startViewTransition?: (cb: () => void | Promise<void>) => { finished: Promise<void> } });
  if (!doc?.startViewTransition || reducedMotion()) {
    await change();
    return;
  }
  try {
    await doc.startViewTransition(change).finished;
  } catch {
    /* a skipped transition still applied the change */
  }
};

/** Fade-and-rise used for cards and lines. */
export const RISE: Keyframe[] = [
  { opacity: 0, transform: 'translateY(12px) scale(0.98)' },
  { opacity: 1, transform: 'translateY(0) scale(1)' },
];
