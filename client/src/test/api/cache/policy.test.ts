import { describe, expect, it } from 'vitest';
import { CACHE_PRESETS, choosePolicy, keepsAnswers, resolvePolicy } from '../../../api/cache/policy';
import { CACHED_ROUTES, isBackgroundWrite, pathOf, resourceOf, routeCacheFor, tagsForWrite } from '../../../api/cache/routes';

describe('069 choosePolicy — the helper that picks the fetching method', () => {
  it.each([
    [{ changes: 'rarely', staleRisk: 'none', oneOff: true }, 'oneOff', 'network-only'],
    [{ changes: 'rarely', staleRisk: 'high' }, 'money', 'network-only'],
    [{ changes: 'constantly', staleRisk: 'high' }, 'money', 'network-only'],
    [{ changes: 'constantly', staleRisk: 'low' }, 'live', 'network-first'],
    [{ changes: 'often', staleRisk: 'low' }, 'list', 'stale-while-revalidate'],
    [{ changes: 'sometimes', staleRisk: 'none' }, 'record', 'stale-while-revalidate'],
    [{ changes: 'rarely', staleRisk: 'none' }, 'reference', 'cache-first'],
    [{ changes: 'rarely', staleRisk: 'low' }, 'settings', 'cache-first'],
  ] as const)('%o → %s (%s)', (traits, preset, strategy) => {
    const picked = choosePolicy(traits);
    expect(picked.preset).toBe(preset);
    expect(picked.policy.strategy).toBe(strategy);
    expect(picked.reason.length).toBeGreaterThan(10);
  });

  it('resolves a preset name, a policy and traits to a policy', () => {
    expect(resolvePolicy('reference')).toBe(CACHE_PRESETS.reference);
    const custom = { strategy: 'cache-first', freshFor: 1, keepFor: 2, revalidateOnFocus: false, volatile: false } as const;
    expect(resolvePolicy(custom)).toBe(custom);
    expect(resolvePolicy({ changes: 'often', staleRisk: 'low' })).toBe(CACHE_PRESETS.list);
  });

  it('never keeps money or one-off answers', () => {
    expect(keepsAnswers(CACHE_PRESETS.money)).toBe(false);
    expect(keepsAnswers(CACHE_PRESETS.oneOff)).toBe(false);
    expect(keepsAnswers(CACHE_PRESETS.reference)).toBe(true);
  });
});

describe('069 routes kept by the API client', () => {
  it('keeps catalogues and clinic set-up', () => {
    for (const url of ['/services', '/service-categories', '/roles', '/roles/r1', '/permissions', '/drug-catalog', '/clinical-catalog', '/branches', '/branches/b1/rooms', '/providers', '/providers/p1/schedule', '/organizations/o1']) {
      expect(routeCacheFor(url), url).not.toBeNull();
    }
    expect(routeCacheFor('/services')?.preset).toBe('reference');
    expect(routeCacheFor('/branches/b1/working-hours')?.preset).toBe('settings');
  });

  it('never keeps patient records, visits, money, reports, files or sign-in by default', () => {
    const never = [
      '/patients', '/patients/p1', '/patients/p1/balance', '/patients/search', '/appointments', '/appointments/today', '/encounters/e1',
      '/invoices', '/invoices/i1', '/payments', '/billing/collections', '/billing-settings', '/cash-counts', '/reports/revenue',
      '/documents/d1/download', '/auth/status', '/notifications', '/users', '/users/me/preferences', '/subscription', '/messages',
    ];
    for (const url of never) expect(routeCacheFor(url), url).toBeNull();
    for (const rule of CACHED_ROUTES) expect(['reference', 'settings']).toContain(rule.preset);
  });

  it('reads the path without query, base or trailing slash', () => {
    expect(pathOf('/services/?q=a')).toBe('/services');
    expect(pathOf('services')).toBe('/services');
    expect(resourceOf('/patients/p1/balance')).toBe('patients');
  });

  it('names what a saved change makes stale', () => {
    expect(tagsForWrite('/services/s1')).toEqual(['services']);
    expect(tagsForWrite('/users/u1')).toEqual(['users', 'providers']);
    expect(tagsForWrite('/branches/b1/working-hours/copy')).toEqual(['branches', 'providers']);
    expect(tagsForWrite('/organization/address')).toEqual(['organization']);
  });

  // #1146: a branch's rooms, hours and holidays are read under the branch and changed at the top level. The change has to
  // carry the tag the list is kept under, or the list goes on answering with what it held before the save.
  it('a change to one room, hour or holiday carries the branch list it appears in', () => {
    expect(tagsForWrite('/rooms/r1')).toEqual(['rooms', 'branches']);
    expect(tagsForWrite('/working-hours/w1')).toEqual(['working-hours', 'branches']);
    expect(tagsForWrite('/holidays/h1')).toEqual(['holidays', 'branches']);
    for (const url of ['/rooms/r1', '/working-hours/w1', '/holidays/h1']) {
      expect(tagsForWrite(url)).toContain('branches');
    }
    expect(isBackgroundWrite('/users/me/preferences')).toBe(true);
    expect(isBackgroundWrite('/notifications/n1/read')).toBe(true);
    expect(isBackgroundWrite('/patients/p1')).toBe(false);
  });
});
