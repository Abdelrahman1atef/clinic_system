import { logger } from '../../src/config/logger';
import { buildSummary, registerSummarySource, summaryKeys } from '../../src/modules/patient/patient.summary';
import {
  buildToothHistory, registerToothHistorySource, toothHistoryKinds, type ToothHistoryEntry,
} from '../../src/modules/patient/patient.tooth-history';

/** 021 research R4 / R6: the hub's plugin seams. Pure registries — no database. */
const PATIENT = 'patient-1';
const ORG = 'org-1';
const viewer = (...permissions: string[]) => ({ id: 'user-1', permissions: new Set(permissions) });

/** Resolves once every listed source has started — a sequential runner would never get there. */
const barrier = (count: number) => {
  let started = 0;
  let open!: () => void;
  const all = new Promise<void>((resolve) => (open = resolve));
  return () => {
    if (++started === count) open();
    return all;
  };
};

const withTimeout = <T>(work: Promise<T>, ms = 500): Promise<T> =>
  Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('sources did not run in parallel')), ms))]);

const entry = (kind: string, occurred_at: string, id: string): ToothHistoryEntry => ({ kind, occurred_at, source: { type: kind, id }, data: { tooth_number: 14 } });

describe('patient summary registry', () => {
  let error: jest.SpyInstance;
  beforeEach(() => {
    error = jest.spyOn(logger, 'error').mockImplementation(() => logger);
  });
  afterEach(() => error.mockRestore());

  it('passes the patient, organisation and viewer to each source and keys the result by source', async () => {
    const load = jest.fn(async () => [{ id: 'a1' }]);
    registerSummarySource({ key: 't_open', load });
    const who = viewer();
    const summary = await buildSummary(PATIENT, ORG, who);
    expect(summary.t_open).toEqual([{ id: 'a1' }]);
    expect(load).toHaveBeenCalledWith(PATIENT, ORG, who);
  });

  it('leaves out a source whose grant the caller lacks — the key is absent, not null', async () => {
    const load = jest.fn(async () => ({ caries: 3 }));
    registerSummarySource({ key: 't_dental', permission: 'dental_chart:read', load });

    const without = await buildSummary(PATIENT, ORG, viewer('patients:read'));
    expect('t_dental' in without).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(summaryKeys(viewer('patients:read').permissions)).not.toContain('t_dental');

    const withGrant = await buildSummary(PATIENT, ORG, viewer('patients:read', 'dental_chart:read'));
    expect(withGrant.t_dental).toEqual({ caries: 3 });
    expect(summaryKeys(viewer('dental_chart:read').permissions)).toContain('t_dental');
  });

  it('gives null for a source with nothing to show', async () => {
    registerSummarySource({ key: 't_empty', load: async () => undefined });
    const summary = await buildSummary(PATIENT, ORG, viewer());
    expect('t_empty' in summary).toBe(true);
    expect(summary.t_empty).toBeNull();
  });

  it('runs the sources in parallel', async () => {
    const gate = barrier(2);
    registerSummarySource({ key: 't_par_a', load: async () => { await gate(); return 'a'; } });
    registerSummarySource({ key: 't_par_b', load: async () => { await gate(); return 'b'; } });
    const summary = await withTimeout(buildSummary(PATIENT, ORG, viewer()));
    expect(summary).toMatchObject({ t_par_a: 'a', t_par_b: 'b' });
  });

  it('turns a throwing source into null, logs it, and still answers with the others', async () => {
    registerSummarySource({ key: 't_broken', load: async () => { throw new Error('boom'); } });
    registerSummarySource({ key: 't_sync_broken', load: () => { throw new Error('sync boom'); } });
    registerSummarySource({ key: 't_fine', load: async () => 1 });
    const summary = await buildSummary(PATIENT, ORG, viewer());
    expect(summary.t_broken).toBeNull();
    expect(summary.t_sync_broken).toBeNull();
    expect(summary.t_fine).toBe(1);
    expect(error).toHaveBeenCalledWith('patient-summary source failed', expect.objectContaining({ key: 't_broken', patient_id: PATIENT }));
    expect(error).toHaveBeenCalledWith('patient-summary source failed', expect.objectContaining({ key: 't_sync_broken' }));
  });

  it('replaces a source registered again under the same key', async () => {
    registerSummarySource({ key: 't_twice', load: async () => 'old' });
    registerSummarySource({ key: 't_twice', load: async () => 'new' });
    expect((await buildSummary(PATIENT, ORG, viewer())).t_twice).toBe('new');
  });
});

describe('tooth history registry', () => {
  let error: jest.SpyInstance;
  beforeEach(() => {
    error = jest.spyOn(logger, 'error').mockImplementation(() => logger);
  });
  afterEach(() => error.mockRestore());

  it('merges the entries of every source, newest first, and passes the tooth and viewer along', async () => {
    const load = jest.fn(async () => [entry('conditions', '2026-03-01T10:00:00.000Z', 'c1'), entry('status', '2026-01-01T10:00:00.000Z', 's1')]);
    registerToothHistorySource({ key: 'th_dental', kinds: ['conditions', 'status'], load });
    registerToothHistorySource({ key: 'th_findings', kinds: ['findings'], load: async () => [entry('findings', '2026-02-01T10:00:00.000Z', 'f1')] });
    const who = viewer();
    const entries = await buildToothHistory(PATIENT, ORG, 14, who);
    expect(entries.map((e) => e.source.id)).toEqual(['c1', 'f1', 's1']);
    expect(load).toHaveBeenCalledWith(PATIENT, ORG, 14, who, undefined);
  });

  it('skips a source without the caller\'s grant — silently', async () => {
    const load = jest.fn(async () => [entry('plans', '2026-04-01T10:00:00.000Z', 'p1')]);
    registerToothHistorySource({ key: 'th_plans', kinds: ['plans'], permission: 'treatment_plans:read', load });
    const without = await buildToothHistory(PATIENT, ORG, 14, viewer('dental_chart:read'));
    expect(without.some((e) => e.kind === 'plans')).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(toothHistoryKinds(viewer('dental_chart:read').permissions)).not.toContain('plans');

    const withGrant = await buildToothHistory(PATIENT, ORG, 14, viewer('treatment_plans:read'));
    expect(withGrant.map((e) => e.source.id)).toContain('p1');
    expect(toothHistoryKinds(viewer('treatment_plans:read').permissions)).toContain('plans');
  });

  it('filters by kinds: other sources are not loaded and other kinds of a loaded source are dropped', async () => {
    const perio = jest.fn(async () => [entry('perio', '2026-05-01T10:00:00.000Z', 'x1')]);
    registerToothHistorySource({ key: 'th_perio', kinds: ['perio'], load: perio });
    const entries = await buildToothHistory(PATIENT, ORG, 14, viewer('treatment_plans:read'), ['conditions']);
    expect(entries.map((e) => e.kind)).toEqual(['conditions']);
    expect(perio).not.toHaveBeenCalled();
  });

  it('runs the sources in parallel', async () => {
    const gate = barrier(2);
    registerToothHistorySource({ key: 'th_par_a', kinds: ['par'], load: async () => { await gate(); return [entry('par', '2026-06-01T00:00:00.000Z', 'pa')]; } });
    registerToothHistorySource({ key: 'th_par_b', kinds: ['par'], load: async () => { await gate(); return [entry('par', '2026-06-02T00:00:00.000Z', 'pb')]; } });
    const entries = await withTimeout(buildToothHistory(PATIENT, ORG, 14, viewer(), ['par']));
    expect(entries.map((e) => e.source.id)).toEqual(['pb', 'pa']);
  });

  it('drops a throwing source, logs it, and still answers with the others', async () => {
    registerToothHistorySource({ key: 'th_broken', kinds: ['broken', 'par'], load: async () => { throw new Error('boom'); } });
    const entries = await buildToothHistory(PATIENT, ORG, 14, viewer(), ['par', 'broken']);
    expect(entries.map((e) => e.source.id)).toEqual(['pb', 'pa']);
    expect(error).toHaveBeenCalledWith('tooth-history source failed', expect.objectContaining({ key: 'th_broken', patient_id: PATIENT, tooth_number: 14 }));
  });
});
