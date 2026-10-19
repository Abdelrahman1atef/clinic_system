import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { cleanProps, configureTracking, flush, propsOf, track, trackMarkedElements, EVENT_NAMES, PROP_KEYS } from '../src/islands/track';

/** 031 (MVP v1.26 §26 G20; LANDING §8): anonymous statistics — allow-listed names and keys, nothing personal. */
const sent = () =>
  (vi.mocked(fetch).mock.calls as [string, RequestInit][]).flatMap(([, init]) => (JSON.parse(String(init.body)) as { events: Record<string, unknown>[] }).events);

describe('site statistics', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(null, { status: 202 }))));
    configureTracking('http://api.test');
    flush();
    vi.mocked(fetch).mockClear();
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('batches events to the public API with a random session id and no personal data', () => {
    track('specialty_selected', { specialty: 'dentistry', via: 'list', email: 'a@b.test', phone: '0500000000' } as never);
    track('cta_clicked', { cta: 'start_trial', location: 'convert' });
    flush();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://api.test/api/public/events');
    expect(init).toMatchObject({ method: 'POST', keepalive: true });
    const events = sent();
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ name: 'specialty_selected', props: { specialty: 'dentistry', via: 'list' }, language: 'en' });
    expect(events[0].session_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(events[1].session_id).toBe(events[0].session_id);
    expect(JSON.stringify(events)).not.toMatch(/a@b\.test|0500000000/);
  });

  it('keeps only allow-listed keys and short values', () => {
    expect(cleanProps({ specialty: 'x'.repeat(200), name: 'Huda' } as never)).toEqual({ specialty: 'x'.repeat(64) });
  });

  it('counts marked page views and clicks on the static pages', () => {
    document.body.innerHTML = `
      <div data-track-view="pricing_viewed"></div>
      <a href="#trial" data-track="plan_selected" data-track-plan="clinic">Choose</a>
      <a href="#x" data-track="not_an_event">Other</a>`;
    trackMarkedElements('http://api.test');
    (document.querySelector('[data-track-plan]') as HTMLAnchorElement).click();
    (document.querySelector('[data-track="not_an_event"]') as HTMLAnchorElement).click();
    flush();
    const names = sent().map((e) => e.name);
    expect(names).toEqual(['pricing_viewed', 'plan_selected']);
    expect(sent()[1]).toMatchObject({ props: { plan: 'clinic' } });
    const link = document.createElement('a');
    link.dataset.track = 'signup_started';
    link.dataset.trackLocation = 'hero';
    expect(propsOf(link)).toEqual({ location: 'hero' });
  });

  it('uses the same event names and keys as the server', () => {
    const server = fs.readFileSync(path.resolve(__dirname, '../../server/src/modules/site-event/site-event.service.ts'), 'utf8');
    for (const name of EVENT_NAMES) expect(server).toContain(`'${name}'`);
    for (const key of PROP_KEYS) expect(server).toContain(`'${key}'`);
  });

  it('marks every static trial and plan link of the site', () => {
    const files = ['src/components/sections/Classic.astro', 'src/components/sections/PricingTable.astro', 'src/components/pages/SpecialtyPage.astro'];
    for (const file of files) {
      const source = fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
      const links = source.match(/<a href=\{signupUrl\([^>]*>/g) ?? [];
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) expect(link).toMatch(/data-track="(signup_started|plan_selected)"/);
    }
  });
});
