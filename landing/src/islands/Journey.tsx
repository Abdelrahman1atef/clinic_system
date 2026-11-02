import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Button, buttonClassName, cn } from '@clinic/ui';
import { localePath } from '../i18n/fill';
import type { Copy } from '../i18n';
import { CopyProvider } from './copy';
import { bySlug, type Lang, type Snapshot, type Specialty } from '../data/site';
import { useLiveRegistry } from './registry';
import { rebaseApp } from './base';
import { BodyExplorer, DentalArchScene, RegionScene, SpecialtyList, StatusScreen, Tour, prefetchJourney, prefetchWhenIdle, sceneOf } from './scenes';
import type { TourStep } from './workspace/workspace';
import { configureTracking, track } from './track';

/**
 * 031 (MVP v1.26 §26 G24; LANDING §2, §5; contracts/landing.md *Journey island state*): the "Hi, Doc" journey —
 * intro → choose → body | list → specialty → tour → convert. The chosen specialty lives in the address (`?s=`, back
 * button works); *Skip intro* and a returning visitor start at *choose*; nothing traps the visitor (the classic page is
 * right below). Reduced motion turns the intro's animation off (CSS).
 *
 * 033 (MVP v1.28 G27–G30): a dark stage; an available or partial specialty opens its workspace scene (the dental arch
 * for Dentistry, a generic scene otherwise), any other status the honest not-yet screen; the explorer, list, scenes,
 * status screen and tour are separate chunks loaded on demand (warmed on hover / focus / idle); the registry is read
 * live after the first paint (the build snapshot until then, and whenever the API cannot be reached).
 */
export type Stage = 'intro' | 'choose' | 'body' | 'list' | 'specialty' | 'tour' | 'convert';

export interface JourneyProps {
  lang: Lang;
  /** This language's strings only (`copyFor(lang)`). */
  copy: Copy;
  snapshot: Snapshot;
  apiBase: string;
  /** `null` when self-service sign-up is off — only *Book a demo* is offered. */
  signupBase: string | null;
  /** D3 P5: the build-time app address `signupBase` starts with - lets the runtime address (/site-config.js) replace it. */
  appBase?: string;
  whatsapp: string;
}

const RETURNING_KEY = 'clinic-site.returning';

const readReturning = () => {
  try {
    return sessionStorage.getItem(RETURNING_KEY) === '1';
  } catch {
    return false;
  }
};

const markReturning = () => {
  try {
    sessionStorage.setItem(RETURNING_KEY, '1');
  } catch {
    // private browsing: the intro simply plays again
  }
};

const setAddress = (slug: string | null, push: boolean) => {
  const url = new URL(window.location.href);
  if (slug) url.searchParams.set('s', slug);
  else url.searchParams.delete('s');
  window.history[push ? 'pushState' : 'replaceState']({ s: slug }, '', url);
};

const hasWorkspace = (s: Specialty) => s.status === 'available' || s.status === 'partial';

/** Holds the stage's height while a chunk loads, so nothing below it jumps. */
const Loading = () => <div className="min-h-[28rem]" aria-busy="true" />;

/** Props that warm the journey's chunks when the visitor points at or focuses a way in. */
const warm = { onPointerEnter: prefetchJourney, onFocus: prefetchJourney };

export function Journey(props: JourneyProps) {
  return (
    <CopyProvider copy={props.copy}>
      <JourneyStages {...props} />
    </CopyProvider>
  );
}

function JourneyStages({ lang, copy, snapshot, apiBase, signupBase, appBase, whatsapp }: JourneyProps) {
  const d = copy;
  const live = useLiveRegistry(snapshot, apiBase);
  const liveRef = useRef(live);
  liveRef.current = live;
  const [stage, setStage] = useState<Stage>('intro');
  const [specialty, setSpecialty] = useState<Specialty | null>(null);
  const [via, setVia] = useState<'body' | 'list'>('list');
  const [tourStart, setTourStart] = useState<TourStep | null>(null);

  const fromAddress = useCallback(() => {
    const slug = new URL(window.location.href).searchParams.get('s');
    const found = slug ? bySlug(slug, liveRef.current) : undefined;
    if (found) {
      setSpecialty(found);
      setStage('specialty');
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    configureTracking(apiBase);
    track('landing_view', { device: window.matchMedia?.('(max-width: 640px)').matches ? 'phone' : 'desktop' });
    if (!fromAddress() && readReturning()) setStage('choose');
    const onPop = () => {
      if (!fromAddress()) {
        setSpecialty(null);
        setStage('choose');
      }
    };
    window.addEventListener('popstate', onPop);
    const cancelIdle = prefetchWhenIdle();
    return () => {
      window.removeEventListener('popstate', onPop);
      cancelIdle();
    };
  }, [apiBase, fromAddress]);

  // The live registry arrived: the chosen specialty takes its current status and coverage.
  useEffect(() => {
    setSpecialty((current) => (current ? (bySlug(current.slug, live) ?? current) : current));
  }, [live]);

  const start = (skipped: boolean) => {
    markReturning();
    track(skipped ? 'journey_skipped' : 'journey_started');
    setStage('choose');
  };

  const choose = (s: Specialty, how: 'body' | 'list') => {
    setSpecialty(s);
    setVia(how);
    setStage('specialty');
    setAddress(s.slug, true);
    track('specialty_selected', { specialty: s.slug, status: s.status, via: how });
    if (hasWorkspace(s)) track('workspace_preview_viewed', { specialty: s.slug, status: s.status });
    else track('specialty_request_opened', { specialty: s.slug });
  };

  const back = () => {
    track('journey_back', { stage: specialty && hasWorkspace(specialty) ? 'workspace' : 'not_yet' });
    setSpecialty(null);
    setStage(via);
    setAddress(null, true);
  };

  const openTour = (step: TourStep | null) => {
    if (specialty) track('demo_started', { specialty: specialty.slug, ...(step ? { step } : {}) });
    setTourStart(step);
    setStage('tour');
  };

  const signupLink = signupBase && specialty ? `${signupBase}&s=${encodeURIComponent(specialty.slug)}` : signupBase;
  const signupHref = signupLink && appBase ? rebaseApp(signupLink, appBase) : signupLink;
  const Scene = specialty && sceneOf(specialty, live) === 'dental' ? DentalArchScene : RegionScene;

  return (
    <div data-theme="dark" className="journey-stage text-text">
      <div className="mx-auto flex min-h-[70vh] max-w-content flex-col justify-center px-ds-5 py-ds-9">
        {stage === 'intro' && (
          <div className="space-y-ds-4">
            {/* Painted at once (no fade-in): the greeting is the page's largest text, so the first paint is its LCP. */}
            <p className="text-h1 font-bold text-text">{d.journey.hi}</p>
            <p className="rise-in text-h2 text-text-secondary [animation-delay:600ms]">{d.journey.dive}</p>
            <p className="rise-in text-lg text-text-secondary [animation-delay:1200ms]">{d.journey.one_system}</p>
            <div className="rise-in flex flex-wrap items-center gap-ds-4 pt-ds-4 [animation-delay:1800ms]">
              <Button {...warm} onClick={() => start(false)}>{d.journey.explore_cta}</Button>
              <Button variant="ghost" {...warm} onClick={() => start(true)}>{d.journey.skip_intro}</Button>
            </div>
          </div>
        )}

        {stage === 'choose' && (
          <div className="rise-in space-y-ds-5">
            <h2 className="text-h1 text-text">{d.journey.what_do_you_practise}</h2>
            <div className="flex flex-wrap gap-ds-3">
              <Button {...warm} onClick={() => { setStage('body'); track('explore_mode_selected', { mode: 'body' }); }}>{d.journey.explore_body}</Button>
              <Button variant="secondary" {...warm} onClick={() => { setStage('list'); track('explore_mode_selected', { mode: 'list' }); }}>{d.journey.browse_all}</Button>
            </div>
          </div>
        )}

        <Suspense fallback={<Loading />}>
          {(stage === 'body' || stage === 'list') && (
            <div className="space-y-ds-4">
              <div className="flex items-center justify-between gap-ds-3">
                <h2 className="text-h2 text-text">{d.journey.what_do_you_practise}</h2>
                <Button variant="ghost" size="sm" onClick={() => { track('journey_back', { stage }); setStage('choose'); }}>{d.journey.back}</Button>
              </div>
              {stage === 'body' ? (
                <BodyExplorer lang={lang} snapshot={live} onSelect={(s) => choose(s, 'body')} />
              ) : (
                <SpecialtyList lang={lang} snapshot={live} onSelect={(s) => choose(s, 'list')} />
              )}
              <a href={localePath('/specialties/request/', lang)} className="inline-block text-md text-primary underline">
                {d.journey.request_unlisted}
              </a>
            </div>
          )}

          {stage === 'specialty' && specialty && (
            hasWorkspace(specialty) ? (
              <Scene key={specialty.slug} lang={lang} specialty={specialty} signupHref={signupHref} onTour={openTour} onBack={back} />
            ) : (
              <StatusScreen lang={lang} specialty={specialty} signupHref={signupHref} onTour={() => openTour(null)} onBack={back} />
            )
          )}

          {stage === 'tour' && <Tour lang={lang} start={tourStart} onFinish={() => setStage('convert')} />}
        </Suspense>

        {stage === 'convert' && (
          <section className="rise-in space-y-ds-4" aria-labelledby="convert-title">
            <h2 id="convert-title" className="text-h1 text-text">{d.convert.title}</h2>
            <p className="text-md text-text-secondary">{d.convert.trust}</p>
            <div className="flex flex-wrap gap-ds-3">
              {signupHref && (
                <a href={signupHref} className={buttonClassName({})} onClick={() => track('cta_clicked', { cta: 'start_trial', location: 'convert' })}>
                  {d.nav.start_trial}
                </a>
              )}
              <a href={localePath('/demo/', lang)} className={buttonClassName({ variant: 'secondary' })} onClick={() => track('cta_clicked', { cta: 'book_demo', location: 'convert' })}>
                {d.nav.book_demo}
              </a>
              {whatsapp && (
                <a href={whatsapp} className={cn(buttonClassName({ variant: 'ghost' }))} onClick={() => track('cta_clicked', { cta: 'whatsapp', location: 'convert' })}>
                  {d.convert.whatsapp}
                </a>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

export default Journey;
