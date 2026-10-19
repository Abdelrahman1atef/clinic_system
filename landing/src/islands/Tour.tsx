import { useRef, useState, type KeyboardEvent, type TouchEvent } from 'react';
import { Button, cn } from '@clinic/ui';
import { fill } from '../i18n/fill';
import type { Copy } from '../i18n';
import { CopyProvider, useCopy } from './copy';
import type { Lang } from '../data/site';
import { track } from './track';

/**
 * 031 (LANDING §5 S7): the guided tour — seven steps over illustrative screens drawn with the design system (real
 * screenshots from the demo clinic replace them later, an owner item). Arrow keys and swipes move; progress dots; the last
 * step hands over to the conversion card.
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

export function Tour({ lang, onFinish, start = null }: { lang: Lang; onFinish?: () => void; /** 033: a workspace card opens the tour at its step. */ start?: TourStep | null }) {
  const t = useCopy().tour;
  const [index, setIndex] = useState(() => Math.max(0, start ? TOUR_STEPS.indexOf(start) : 0));
  const touchX = useRef<number | null>(null);
  const step = TOUR_STEPS[index];
  const last = index === TOUR_STEPS.length - 1;
  const rtl = lang === 'ar';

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
        <MockScreen step={step} />
        <div>
          <p className="text-sm text-text-secondary">{fill(t.step_of, lang, { current: index + 1, total: TOUR_STEPS.length })}</p>
          <h3 className="mt-ds-1 text-h3 text-text">{t.steps[step].title}</h3>
          <p className="mt-ds-2 text-md text-text-secondary">{t.steps[step].text}</p>
          <p className="mt-ds-3 text-sm text-text-faint">{t.illustrative}</p>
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
