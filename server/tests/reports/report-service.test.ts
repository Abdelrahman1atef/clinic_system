import {
  assertAllowed, canonicalFilters, csvFileName, exportDescription, reportCacheKey, scopeKey,
} from '../../src/modules/report/report.service';
import { CSV_PARTS, REPORT_KEYS, SCOPE_ALLOWS, ACQUISITION_SOURCES, type ReportKey, type ReportScope } from '../../src/modules/report/report.constants';
import { isAppError } from '../../src/shared/errors';

const ME = { id: 'user-1', organization_id: 'org-1' };

const refusal = (fn: () => void): number | null => {
  try {
    fn();
    return null;
  } catch (err) {
    return isAppError(err) ? err.status : -1;
  }
};

/** 025 T008 (research R5, R7, R8; MVP v1.20 §15 rules 3, 14, 15): the report module's shared rules. */
describe('report service rules', () => {
  it('lists the eight reports, the CSV parts and the acquisition sources', () => {
    expect(REPORT_KEYS).toHaveLength(8);
    expect(CSV_PARTS.revenue).toEqual(['periods', 'methods']);
    expect(CSV_PARTS.patients).toEqual(['seen', 'acquisition', 'imported']);
    expect(ACQUISITION_SOURCES).toEqual(['walk_in', 'social_media', 'referral', 'insurance', 'advertising', 'other', 'not_recorded']);
  });

  // contracts/endpoints.md *Auth matrix* — the scope rule behind the §20 replay.
  const EXPECTED: Record<ReportScope, ReportKey[]> = {
    all: [...REPORT_KEYS],
    summary: ['dashboard', 'revenue', 'revenue_by_doctor', 'revenue_by_service', 'appointments', 'no_shows', 'patients'],
    financial: ['dashboard', 'revenue', 'revenue_by_doctor', 'revenue_by_service', 'outstanding'],
  };

  it.each(['all', 'summary', 'financial'] as ReportScope[])('lets %s read exactly its reports', (scope) => {
    expect([...SCOPE_ALLOWS[scope]]).toEqual(EXPECTED[scope]);
    for (const report of REPORT_KEYS) {
      expect(refusal(() => assertAllowed(report, scope, {}, ME))).toBe(EXPECTED[scope].includes(report) ? null : 403);
    }
  });

  it('refuses the acquisition part and another provider to summary only', () => {
    expect(refusal(() => assertAllowed('patients', 'summary', { part: 'acquisition' }, ME))).toBe(403);
    expect(refusal(() => assertAllowed('patients', 'summary', { part: 'seen' }, ME))).toBeNull();
    expect(refusal(() => assertAllowed('patients', 'all', { part: 'acquisition' }, ME))).toBeNull();
    expect(refusal(() => assertAllowed('revenue', 'summary', { provider_id: 'user-2' }, ME))).toBe(403);
    expect(refusal(() => assertAllowed('revenue', 'summary', { provider_id: 'user-1' }, ME))).toBeNull();
    expect(refusal(() => assertAllowed('revenue', 'financial', { provider_id: 'user-2' }, ME))).toBeNull();
  });

  it('keys the cache by organisation, report, scope and the canonical filters', () => {
    expect(scopeKey('all', ME)).toBe('all');
    expect(scopeKey('financial', ME)).toBe('fin');
    expect(scopeKey('summary', ME)).toBe('own:user-1');
    const filters = { to: '2026-10-08', from: '2026-10-01', group_by: 'day', branch_id: null, provider_id: undefined, fresh: true, format: 'csv', part: 'methods' };
    expect(canonicalFilters(filters)).toBe('from=2026-10-01&group_by=day&to=2026-10-08');
    expect(reportCacheKey('revenue', 'summary', ME, filters)).toBe('org:org-1:rpt:revenue:own:user-1:from=2026-10-01&group_by=day&to=2026-10-08');
    // The same filters in another order share the key; a page of a list does not.
    expect(canonicalFilters({ from: 'a', to: 'b' })).toBe(canonicalFilters({ to: 'b', from: 'a' }));
    expect(canonicalFilters({ skip: 20, take: 20 })).toBe('skip=20&take=20');
  });

  it('names the CSV file and its audit description (research R8)', () => {
    expect(csvFileName('revenue_by_doctor', 'rows', { from: '2026-10-01', to: '2026-10-08' })).toBe('revenue-by-doctor-rows-2026-10-01-2026-10-08.csv');
    expect(exportDescription('revenue', 'periods', { from: '2026-10-01', to: '2026-10-08', branch_id: null, provider_id: null }))
      .toBe('export revenue/periods csv 2026-10-01..2026-10-08 branch all provider all');
    expect(exportDescription('no_shows', 'list', { from: '2026-10-01', to: '2026-10-08', branch_id: 'b-1', provider_id: 'p-1' }))
      .toBe('export no_shows/list csv 2026-10-01..2026-10-08 branch b-1 provider p-1');
  });
});
