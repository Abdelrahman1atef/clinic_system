import { useEffect, useRef } from 'react';
import { Button, buttonClassName } from '@clinic/ui';
import { fill, localePath } from '../i18n/fill';
import { useCopy } from './copy';
import { nameOf, SIGNUP_STATUSES, type Lang, type Specialty } from '../data/site';
import { StatusChip } from './StatusChip';
import { track } from './track';

/**
 * 031 (LANDING §5 S5a–S5c, §6.2): what a chosen specialty shows — *available*: "This is your clinic" and the tour;
 * *partial*: what is included today and what is not yet; *beta*, *planned*, *requested*: an honest "not there yet" with
 * the request form (design partner pre-ticked for planned work). Request counts appear only when the registry gives one.
 *
 * 033 (US5; MVP v1.28): in the journey only the not-yet statuses reach this screen (available and partial open their
 * workspace scene); it sits on the dark stage as a glass card, with its heading focused when it opens.
 */
export interface StatusScreenProps {
  lang: Lang;
  specialty: Specialty;
  signupHref: string | null;
  onTour: () => void;
  onBack: () => void;
}

const requestHref = (lang: Lang, slug: string, partner = false) =>
  `${localePath('/specialties/request/', lang)}?s=${encodeURIComponent(slug)}${partner ? '&partner=1' : ''}`;

export function StatusScreen({ lang, specialty, signupHref, onTour, onBack }: StatusScreenProps) {
  const d = useCopy();
  const t = d.screens;
  const name = nameOf(specialty, lang);
  const coverage = specialty.coverage ?? [];
  const cta = (label: string, href: string, variant: 'primary' | 'secondary' | 'ghost', key: string) => (
    <a key={key} href={href} className={buttonClassName({ variant })} onClick={() => track('cta_clicked', { cta: key, location: 'journey', specialty: specialty.slug })}>
      {label}
    </a>
  );
  const canSignUp = signupHref !== null && SIGNUP_STATUSES.includes(specialty.status);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [specialty.slug]);

  return (
    <section className="scene-glass rise-in space-y-ds-5 rounded-lg p-ds-6" aria-labelledby="status-title">
      <div className="flex flex-wrap items-center gap-ds-3">
        <StatusChip status={specialty.status} lang={lang} />
        <Button variant="ghost" size="sm" onClick={onBack}>
          {d.journey.choose_another}
        </Button>
      </div>

      {specialty.status === 'available' && (
        <>
          <h2 id="status-title" ref={heading} tabIndex={-1} className="text-h1 text-text outline-none">{fill(t.available_title, lang, { specialty: name })}</h2>
          <p className="text-lg text-text-secondary">{t.available_subtitle}</p>
          <p className="text-md text-text-secondary">{lang === 'ar' ? specialty.summary_ar : specialty.summary}</p>
        </>
      )}

      {specialty.status === 'partial' && (
        <>
          <h2 id="status-title" ref={heading} tabIndex={-1} className="text-h2 text-text outline-none">{t.partial_title}</h2>
          <div className="grid gap-ds-4 md:grid-cols-2">
            <div className="rounded-md border border-border bg-surface p-ds-4">
              <h3 className="mb-ds-2 text-h3 text-success-text">{t.included_today}</h3>
              <ul className="list-disc space-y-ds-1 ps-ds-5 text-md text-text">
                {coverage.filter((c) => c.included).map((c) => <li key={c.text}>{lang === 'ar' ? c.text_ar : c.text}</li>)}
              </ul>
            </div>
            <div className="rounded-md border border-border bg-surface p-ds-4">
              <h3 className="mb-ds-2 text-h3 text-text-secondary">{t.not_yet}</h3>
              <ul className="list-disc space-y-ds-1 ps-ds-5 text-md text-text">
                {coverage.filter((c) => !c.included).map((c) => <li key={c.text}>{lang === 'ar' ? c.text_ar : c.text}</li>)}
              </ul>
            </div>
          </div>
        </>
      )}

      {!['available', 'partial'].includes(specialty.status) && (
        <>
          <h2 id="status-title" ref={heading} tabIndex={-1} className="text-h2 text-text outline-none">{t.not_there_title}</h2>
          <p className="text-lg text-text">{t.not_there_2}</p>
          <p className="text-md text-text-secondary">{t.not_there_3}</p>
          {specialty.request_count !== null && <p className="text-md font-semibold text-text">{fill(t.request_count, lang, { count: specialty.request_count, specialty: name })}</p>}
        </>
      )}

      <div className="flex flex-wrap gap-ds-3">
        {['available', 'partial'].includes(specialty.status) && (
          <Button onClick={() => { track('demo_started', { specialty: specialty.slug }); onTour(); }}>
            {t.take_tour}
          </Button>
        )}
        {canSignUp && cta(d.nav.start_trial, signupHref, 'secondary', 'start_trial')}
        {specialty.status === 'partial' && cta(t.tell_us_missing, requestHref(lang, specialty.slug), 'ghost', 'tell_us_missing')}
        {specialty.status === 'beta' && cta(t.apply_early_access, requestHref(lang, specialty.slug), 'primary', 'apply_early_access')}
        {(specialty.status === 'planned' || specialty.status === 'in_development') && cta(t.design_partner, requestHref(lang, specialty.slug, true), 'primary', 'design_partner')}
        {specialty.status === 'requested' && cta(t.request_my_specialty, requestHref(lang, specialty.slug), 'primary', 'request_my_specialty')}
        {!['available', 'partial'].includes(specialty.status) && cta(t.see_what_we_do, `${localePath('/dentistry/', lang)}`, 'ghost', 'see_what_we_do')}
        {cta(d.nav.book_demo, `${localePath('/demo/', lang)}?s=${encodeURIComponent(specialty.slug)}`, 'ghost', 'book_demo')}
      </div>
    </section>
  );
}

export default StatusScreen;
