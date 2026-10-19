import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Button, buttonClassName } from '@clinic/ui';
import { CalendarDays, ClipboardList, FileImage, FileText, HeartPulse, LayoutDashboard, ListChecks, MessageSquare, Receipt, ShieldCheck, Smile, Stethoscope, Users, type LucideIcon } from 'lucide-react';
import { fill, localePath } from '../../i18n/fill';
import { nameOf, type Lang, type Specialty } from '../../data/site';
import { useCopy } from '../copy';
import { track } from '../track';
import { RISE, play, reducedMotion, stagger } from '../motion';
import { notYetLines, workspaceCards, type CoverageKey, type TourStep } from './workspace';

/**
 * 033 (MVP v1.28 G28; LANDING §5 S4/S5a): "the system adapts to you" — the specialty's picture draws in, shrinks, and
 * the workspace cards assemble around it, ≤ 2.5 s, from the specialty's included coverage only (keyed lines first, in
 * a fixed order, each opening its tour step). *Skip* shows the end state at once; reduced motion starts there. A
 * partial specialty then lists what is not included yet, honestly. The picture is the scene's own (the dental arch,
 * or the generic glow of a region) — see DentalArchScene / RegionScene.
 */
const ICON: Record<CoverageKey, LucideIcon> = {
  appointments: CalendarDays, patients: Users, visits: Stethoscope, intake: HeartPulse, dental_chart: Smile, perio: ListChecks,
  treatment_plans: ClipboardList, documents: FileImage, billing: Receipt, insurance: ShieldCheck, messaging: MessageSquare,
  follow_ups: ListChecks, reports: LayoutDashboard,
};

const GAP_MS = 120;

export interface SceneProps {
  lang: Lang;
  specialty: Specialty;
  signupHref: string | null;
  /** Opens the tour, at a card's step or at its start. */
  onTour: (step: TourStep | null) => void;
  onBack: () => void;
}

export function WorkspaceScene({ lang, specialty, signupHref, onTour, onBack, picture }: SceneProps & { picture: (ref: RefObject<SVGSVGElement | null>) => ReactNode }) {
  const d = useCopy();
  const t = d.scene;
  const cards = workspaceCards(specialty.coverage, lang);
  const missing = specialty.status === 'partial' ? notYetLines(specialty.coverage, lang) : [];
  const [done, setDone] = useState(reducedMotion);
  const art = useRef<SVGSVGElement>(null);
  const cardRefs = useRef<(HTMLLIElement | null)[]>([]);
  const skipped = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  // The new stage's heading takes focus, so keyboard and screen-reader users land on it.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (done) return;
    let cancelled = false;
    void (async () => {
      await play(art.current, [{ opacity: 0, transform: 'scale(1.15)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 600 });
      if (cancelled || skipped.current) return;
      await play(art.current, [{ transform: 'scale(1)' }, { transform: 'scale(0.82)' }], { duration: 400 });
      if (cancelled || skipped.current) return;
      await stagger(cardRefs.current, RISE, GAP_MS, { duration: 420 });
      if (!cancelled && !skipped.current) setDone(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [done]);

  const skip = () => {
    skipped.current = true;
    for (const el of [art.current, ...cardRefs.current]) el?.getAnimations?.().forEach((a) => a.finish());
    setDone(true);
    track('workspace_build_skipped', { specialty: specialty.slug, skipped: 'true' });
  };

  const requestHref = `${localePath('/specialties/request/', lang)}?s=${encodeURIComponent(specialty.slug)}`;

  return (
    <section className="space-y-ds-5" aria-labelledby="scene-title">
      <div className="flex flex-wrap items-center justify-between gap-ds-3">
        <h2 id="scene-title" ref={heading} tabIndex={-1} className="text-h1 text-text outline-none">{fill(t.title, lang, { specialty: nameOf(specialty, lang) })}</h2>
        {!done ? (
          <Button variant="ghost" size="sm" onClick={skip}>{t.skip}</Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={onBack}>{t.choose_another}</Button>
        )}
      </div>
      <div className="grid items-center gap-ds-6 md:grid-cols-[minmax(220px,300px)_1fr]">
        {picture(art)}
        <div>
          {specialty.status === 'partial' && <h3 className="mb-ds-3 text-h3 text-text">{d.screens.included_today}</h3>}
          <ul className="grid gap-ds-3 sm:grid-cols-2 xl:grid-cols-3" aria-label={d.screens.included_today}>
            {cards.map((card, i) => {
              const Icon = card.key ? ICON[card.key] : FileText;
              return (
                <li key={card.id} ref={(el) => { cardRefs.current[i] = el; }} className={done ? undefined : 'scene-card-pending'}>
                  <Button
                    variant="ghost"
                    className="scene-glass h-auto w-full justify-start gap-ds-3 rounded-lg p-ds-4 text-start text-md text-text"
                    onClick={() => {
                      track('workspace_card_opened', { specialty: specialty.slug, card: card.key ?? 'line' });
                      onTour(card.step);
                    }}
                  >
                    <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                    <span>{card.text}</span>
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      {done && (
        <div className="rise-in space-y-ds-4" aria-live="polite">
          <p className="text-h2 text-text">{t.ready}</p>
          {missing.length > 0 && (
            <div>
              <h3 className="text-h3 text-text-secondary">{t.not_yet}</h3>
              <ul className="mt-ds-1 list-disc ps-ds-5 text-md text-text-secondary">
                {missing.map((line) => <li key={line}>{line}</li>)}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-ds-3">
            <Button onClick={() => onTour(null)}>{t.explore_workflow}</Button>
            {signupHref && (
              <a href={signupHref} className={buttonClassName({ variant: 'secondary' })} onClick={() => track('cta_clicked', { cta: 'start_trial', location: 'workspace', specialty: specialty.slug })}>{t.start_trial}</a>
            )}
            {specialty.status === 'partial' && (
              <a href={requestHref} className={buttonClassName({ variant: 'ghost' })} onClick={() => track('cta_clicked', { cta: 'tell_us_missing', location: 'workspace', specialty: specialty.slug })}>{d.screens.tell_us_missing}</a>
            )}
            <a href={`${localePath('/demo/', lang)}?s=${encodeURIComponent(specialty.slug)}`} className={buttonClassName({ variant: 'ghost' })} onClick={() => track('cta_clicked', { cta: 'book_demo', location: 'workspace', specialty: specialty.slug })}>{d.nav.book_demo}</a>
          </div>
        </div>
      )}
    </section>
  );
}
