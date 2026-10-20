import { useEffect, useRef, useState, type KeyboardEvent, type TouchEvent } from 'react';
import { Button, cn } from '@clinic/ui';
import { fill } from '../i18n/fill';
import type { Copy } from '../i18n';
import { CopyProvider, useCopy } from './copy';
import type { Lang } from '../data/site';
import { track } from './track';
import { fallbackOf, screensFor, srcsetOf, type ScreenEntry, type ScreenSet } from './tour/screens';

/**
 * 031 (LANDING §5 S7): the guided tour — seven steps over illustrative screens drawn with the design system. Arrow keys
 * and swipes move; progress dots; the last step hands over to the conversion card.
 *
 * 033 (MVP v1.28 G31): each step shows the real screenshot of the fictional demo clinic in the page's language when
 * one was captured (a phone-sized one on narrow screens, AVIF with WebP fallback, fixed dimensions, lazy after the
 * first, the next step warmed), captioned as such; a step without one, or whose image fails, shows the drawn screen
 * captioned *Illustrative*.
 */
export const TOUR_STEPS = ['today', 'hub', 'visit', 'chart', 'perio', 'plan', 'invoice'] as const;
export type TourStep = (typeof TOUR_STEPS)[number];

function MockScreen({ step }: { step: TourStep }) {
  const rows = { today: 4, hub: 3, visit: 5, chart: 2, perio: 6, plan: 3, invoice: 4 }[step];
  return (
    <div aria-hidden="true" className="overflow-hidden rounded-md border border-border bg-surface shadow-sm">
      <div className="flex items-center gap-ds-2 border-b border-border bg-surface-subtle px-ds-3 py-ds-2">
        <span className="h-2 w-2 rounded-full bg-danger" />
        <span className="h-2 w-2 rounded-full bg-warning" />
        <span className="h-2 w-2 rounded-full bg-success" />
        <span className="ms-ds-3 h-2 w-24 rounded-pill bg-border" />
      </div>
      <div className="grid gap-ds-2 p-ds-4">
        {step === 'chart' ? (
          <div className="grid grid-cols-8 gap-ds-1">
            {Array.from({ length: 16 }, (_, i) => (
              <span key={i} className={cn('h-8 rounded-sm border border-border', i === 5 ? 'bg-primary/30' : i === 11 ? 'bg-warning/30' : 'bg-surface-subtle')} />
            ))}
          </div>
        ) : step === 'today' ? (
          <div className="grid grid-cols-3 gap-ds-2">
            {[3, 2, 1].map((n, col) => (
              <div key={col} className="space-y-ds-1 rounded-sm bg-surface-subtle p-ds-2">
                {Array.from({ length: n }, (_, i) => (
                  <span key={i} className={cn('block h-6 rounded-sm border-s-4 bg-surface', col === 0 ? 'border-primary' : col === 1 ? 'border-warning' : 'border-success')} />
                ))}
              </div>
            ))}
          </div>
        ) : (
          Array.from({ length: rows }, (_, i) => (
            <div key={i} className="flex items-center gap-ds-2">
              <span className={cn('h-3 rounded-pill', i === 1 ? 'w-2/3 bg-primary/40' : 'w-1/2 bg-border')} />
              <span className="h-3 w-1/4 rounded-pill bg-border/60" />
            </div>
          ))
        )}
      </div>
    </div>
  );
}

const DESKTOP_SIZES = '(min-width: 768px) 50vw, 100vw';
const PHONE_MEDIA = '(max-width: 640px)';

const sources = (set: ScreenSet) => [
  ...(set.phone ? (['avif', 'webp'] as const).map((format) => ({ key: `phone-${format}`, media: PHONE_MEDIA, format, entry: set.phone!, sizes: '100vw' })) : []),
  ...(set.desktop ? (['avif', 'webp'] as const).map((format) => ({ key: `desktop-${format}`, media: undefined, format, entry: set.desktop!, sizes: DESKTOP_SIZES })) : []),
];

function Screenshot({ set, alt, eager, onError }: { set: ScreenSet; alt: string; eager: boolean; onError: () => void }) {
  const main = (set.desktop ?? set.phone) as ScreenEntry;
  const fallback = fallbackOf(main);
  if (!fallback) return null;
  return (
    <picture>
      {sources(set).map((s) => (
        <source key={s.key} media={s.media} type={`image/${s.format}`} srcSet={srcsetOf(s.entry, s.format)} sizes={s.sizes} width={s.entry.width} height={s.entry.height} />
      ))}
      <img
        src={fallback.src}
        width={main.width}
        height={main.height}
        alt={alt}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        onError={onError}
        className="h-auto w-full rounded-md border border-border shadow-sm"
      />
    </picture>
  );
}

/** Starts loading a step's screenshot before it is shown (a detached <picture> still picks and fetches its source). */
const warmStep = (set: ScreenSet | null) => {
  if (!set || typeof document === 'undefined') return;
  const main = set.desktop ?? set.phone;
  const fallback = main && fallbackOf(main);
  if (!main || !fallback) return;
  const picture = document.createElement('picture');
  for (const s of sources(set)) {
    const source = document.createElement('source');
    if (s.media) source.media = s.media;
    source.type = `image/${s.format}`;
    source.srcset = srcsetOf(s.entry, s.format);
    source.sizes = s.sizes;
    picture.appendChild(source);
  }
  const img = document.createElement('img');
  img.decoding = 'async';
  img.src = fallback.src;
  picture.appendChild(img);
};

export function Tour({ lang, onFinish, start = null }: { lang: Lang; onFinish?: () => void; /** 033: a workspace card opens the tour at its step. */ start?: TourStep | null }) {
  const t = useCopy().tour;
  const [index, setIndex] = useState(() => Math.max(0, start ? TOUR_STEPS.indexOf(start) : 0));
  const touchX = useRef<number | null>(null);
  const step = TOUR_STEPS[index];
  const last = index === TOUR_STEPS.length - 1;
  const rtl = lang === 'ar';
  const firstIndex = useRef(index);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const set = failed.has(step) ? null : screensFor(step, lang);

  useEffect(() => {
    if (index < TOUR_STEPS.length - 1) warmStep(screensFor(TOUR_STEPS[index + 1], lang));
  }, [index, lang]);

  const go = (next: number) => {
    const bounded = Math.max(0, Math.min(TOUR_STEPS.length - 1, next));
    setIndex(bounded);
    track('demo_step_viewed', { step: TOUR_STEPS[bounded] });
  };
  const forward = () => (last ? (track('demo_completed'), onFinish?.()) : go(index + 1));

  const onKeyDown = (e: KeyboardEvent) => {
    const nextKey = rtl ? 'ArrowLeft' : 'ArrowRight';
    const prevKey = rtl ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === nextKey) go(index + 1);
    if (e.key === prevKey) go(index - 1);
  };
  const onTouchStart = (e: TouchEvent) => {
    touchX.current = e.touches[0]?.clientX ?? null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    if (touchX.current === null) return;
    const dx = (e.changedTouches[0]?.clientX ?? touchX.current) - touchX.current;
    touchX.current = null;
    if (Math.abs(dx) < 40) return;
    go(index + ((dx < 0) !== rtl ? 1 : -1));
  };

  return (
    <section aria-roledescription="carousel" aria-label={t.label} onKeyDown={onKeyDown} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} className="space-y-ds-4">
      <div aria-live="polite" className="grid items-center gap-ds-5 md:grid-cols-2">
        {set ? (
          <Screenshot key={step} set={set} alt={t.steps[step].title} eager={index === firstIndex.current} onError={() => setFailed((f) => new Set(f).add(step))} />
        ) : (
          <MockScreen step={step} />
        )}
        <div>
          <p className="text-sm text-text-secondary">{fill(t.step_of, lang, { current: index + 1, total: TOUR_STEPS.length })}</p>
          <h3 className="mt-ds-1 text-h3 text-text">{t.steps[step].title}</h3>
          <p className="mt-ds-2 text-md text-text-secondary">{t.steps[step].text}</p>
          <p className="mt-ds-3 text-sm text-text-faint">{set ? t.fictional : t.illustrative}</p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-ds-3">
        <Button variant="secondary" size="sm" disabled={index === 0} onClick={() => go(index - 1)}>
          {t.previous}
        </Button>
        <ol className="flex gap-ds-1" aria-hidden="true">
          {TOUR_STEPS.map((s, i) => (
            <li key={s} className={cn('h-2 w-2 rounded-full', i === index ? 'bg-primary' : 'bg-border')} />
          ))}
        </ol>
        <Button size="sm" onClick={forward}>
          {last ? t.finish : t.next}
        </Button>
      </div>
    </section>
  );
}

/** The tour as a page's own island (a published specialty's page), with its strings. */
export function TourIsland({ lang, copy }: { lang: Lang; copy: Copy }) {
  return (
    <CopyProvider copy={copy}>
      <Tour lang={lang} />
    </CopyProvider>
  );
}

export default TourIsland;
