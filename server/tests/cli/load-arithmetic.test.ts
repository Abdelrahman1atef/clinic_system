import fs from 'fs';
import path from 'path';
import { evaluate, isFailure, percentile, pickWeighted, summarise, type Sample, type Slo } from '../../scripts/lib/load';

/**
 * Audit OPS-09 (finish plan D22): the load test's arithmetic is tested without a server - percentiles, the summary that leaves refusals and failures out of
 * the latency figures, the SLO check, and the weighted choice of the next request.
 */
const at = (endpoint: string, ms: number, status = 200): Sample => ({ endpoint, ms, status });
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('percentile', () => {
  it('is the nearest-rank value of an ascending list, as perf-timing.ts reads it', () => {
    const hundred = range(100).map((i) => i + 1);
    expect(percentile(hundred, 50)).toBe(50);
    expect(percentile(hundred, 95)).toBe(95);
    expect(percentile(hundred, 99)).toBe(99);
    expect(percentile(hundred, 100)).toBe(100);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 95)).toBe(0);
  });
});

describe('summarise', () => {
  it('gives per-endpoint percentiles and the overall throughput and error rate', () => {
    const samples = [...range(100).map((i) => at('a', i + 1)), ...range(10).map(() => at('b', 20))];
    const summary = summarise(samples, 11);
    expect(summary).toMatchObject({ requests: 110, perSecond: 10, failed: 0, throttled: 0, errorRate: 0 });
    expect(summary.endpoints.map((e) => e.endpoint)).toEqual(['a', 'b']);
    expect(summary.endpoints[0]).toMatchObject({ count: 100, p50: 50, p95: 95, p99: 99, max: 100 });
    expect(summary.endpoints[1]).toMatchObject({ count: 10, p50: 20, p95: 20 });
  });

  it('counts a 5xx and a request with no answer as failed, a 429 as throttled, and keeps both out of the latency figures', () => {
    const samples = [at('a', 10), at('a', 20), at('a', 5_000, 500), at('a', 30_000, 0), at('a', 1, 429), at('a', 30)];
    const summary = summarise(samples, 6);
    expect(isFailure(500)).toBe(true);
    expect(isFailure(503)).toBe(true);
    expect(isFailure(0)).toBe(true);
    expect(isFailure(404)).toBe(false);
    expect(isFailure(429)).toBe(false);
    expect(summary).toMatchObject({ requests: 6, failed: 2, throttled: 1 });
    expect(summary.errorRate).toBeCloseTo(2 / 6);
    expect(summary.endpoints[0]).toMatchObject({ count: 6, failed: 2, throttled: 1, p50: 20, max: 30 });
  });

  it('handles an empty run and a zero-length one', () => {
    expect(summarise([], 10)).toMatchObject({ requests: 0, perSecond: 0, errorRate: 0, endpoints: [] });
    expect(summarise([at('a', 5)], 0).perSecond).toBe(0);
  });
});

describe('evaluate (the SLO: D14 p95 budgets under load, a ceiling on the error rate)', () => {
  const slo: Slo = { p95BudgetMs: { fast: 500, dashboard: 1_000 }, maxErrorRate: 0.005, minSamples: 30 };
  const run = (extra: Sample[] = []) => [...range(100).map(() => at('fast', 100)), ...range(100).map(() => at('dashboard', 400)), ...extra];

  it('passes a run inside every budget with a small error rate', () => {
    expect(evaluate(summarise(run(), 10), slo)).toEqual([]);
  });

  it('names an endpoint whose p95 is over its budget', () => {
    const slow = [...range(100).map(() => at('fast', 700)), ...range(100).map(() => at('dashboard', 400))];
    expect(evaluate(summarise(slow, 10), slo)).toEqual(['fast: p95 700 ms is over its 500 ms budget']);
    const dashboard = [...range(100).map(() => at('fast', 100)), ...range(100).map(() => at('dashboard', 1_200))];
    expect(evaluate(summarise(dashboard, 10), slo)).toEqual(['dashboard: p95 1200 ms is over its 1000 ms budget']);
  });

  it('fails an error rate over the ceiling, with the numbers', () => {
    const problems = evaluate(summarise(run(range(3).map(() => at('fast', 50, 503))), 10), slo);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/error rate 1\.48 % is over 0\.50 % \(3 of 203 requests failed\)/);
  });

  it('fails an endpoint that was mostly throttled or failed: a p95 of a handful of answers means nothing', () => {
    const throttled = [...range(100).map(() => at('dashboard', 400)), ...range(120).map(() => at('fast', 1, 429)), ...range(10).map(() => at('fast', 90))];
    expect(evaluate(summarise(throttled, 10), slo)).toEqual(['fast: only 10 answered request(s) (120 throttled, 0 failed) - needs 30 for a p95']);
  });

  it('fails a run that made no request', () => {
    expect(evaluate(summarise([], 10), slo)).toEqual(['no request was made']);
  });
});

describe('pickWeighted', () => {
  const items = [{ name: 'a', weight: 30 }, { name: 'b', weight: 20 }, { name: 'c', weight: 50 }];

  it('chooses in proportion to the weights', () => {
    expect(pickWeighted(items, 0).name).toBe('a');
    expect(pickWeighted(items, 0.29).name).toBe('a');
    expect(pickWeighted(items, 0.3).name).toBe('b');
    expect(pickWeighted(items, 0.49).name).toBe('b');
    expect(pickWeighted(items, 0.5).name).toBe('c');
    expect(pickWeighted(items, 0.999).name).toBe('c');
    const drawn = range(10_000).map((i) => pickWeighted(items, i / 10_000).name);
    expect(drawn.filter((n) => n === 'a')).toHaveLength(3_000);
    expect(drawn.filter((n) => n === 'c')).toHaveLength(5_000);
  });
});

describe('the load-test script', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../scripts/load-test.ts'), 'utf8');

  it('is development / staging only and reads only (no write request)', () => {
    expect(source).toContain("assertNotProduction('load-test')");
    expect(source).not.toMatch(/method:\s*'(PUT|PATCH|DELETE)'/);
    expect(source.match(/method:\s*'POST'/g)).toHaveLength(1); // the sign-in
  });

  it('holds every endpoint of its mix to a D14 budget (500 ms, the dashboard 1 s) at 50 users by default', () => {
    expect(source).toMatch(/arg\('users', '50'\)/);
    const budgets = [...source.matchAll(/budgetMs: (\d[\d_]*)/g)].map((m) => Number(m[1].replace('_', '')));
    expect(budgets.length).toBeGreaterThanOrEqual(7);
    expect(budgets.every((b) => b === 500 || b === 1000)).toBe(true);
  });
});
