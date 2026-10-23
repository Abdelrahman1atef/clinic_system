import { describe, expect, it } from 'vitest';
import fallback from '../src/data/snapshot.fallback.json';
import { bySlug, pagePath, published, regions, specialtiesOfRegion, specialties, type Snapshot } from '../src/data/site';

/** 031 (research R3, LANDING §2/§6): the snapshot accessors. */
const snap = fallback as unknown as Snapshot;

describe('site data', () => {
  it('orders specialties and never holds a declined one', () => {
    const list = specialties(snap);
    expect(list.length).toBeGreaterThan(5);
    expect(list.every((s) => s.status !== ('declined' as never))).toBe(true);
    expect(list[0].slug).toBe('dentistry');
  });

  it('publishes pages only for available, partial and beta specialties', () => {
    const pages = published(snap).map((s) => s.status);
    expect(pages.every((status) => ['available', 'partial', 'beta'].includes(status))).toBe(true);
    // A requested specialty has no page; 038 moved Dermatology to beta, so it has one (early access, not a trial).
    expect(published(snap).map((s) => s.slug)).not.toContain('ophthalmology');
    expect(published(snap).find((s) => s.slug === 'dermatology')?.status).toBe('beta');
  });

  it('collects a region with every region below it', () => {
    const mouth = specialtiesOfRegion('mouth', snap).map((s) => s.slug);
    expect(mouth).toEqual(expect.arrayContaining(['dentistry', 'periodontics', 'oral-surgery']));
    expect(specialtiesOfRegion('skin', snap).map((s) => s.slug)).toEqual(['dermatology']);
    expect(regions(snap).map((r) => r.slug).slice(0, 2)).toEqual(['brain', 'head-and-neck']);
  });

  it('builds page paths per language', () => {
    expect(pagePath(bySlug('dentistry', snap)!, 'ar')).toBe('/dentistry/');
    expect(pagePath(bySlug('periodontics', snap)!, 'en')).toBe('/en/dentistry/periodontics/');
  });
});
