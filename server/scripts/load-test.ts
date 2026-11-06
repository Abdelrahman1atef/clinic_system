import dotenv from 'dotenv';

dotenv.config();

import { assertNotProduction } from '../src/shared/deployment';
import { evaluate, pickWeighted, summarise, type Sample, type Slo } from './lib/load';

/**
 * Audit OPS-09 (finish plan D22): the load test. N virtual users (default 50, D22) work a running API for a fixed time, each repeatedly picking one of the
 * busiest reads (R26 / D14's list, weighted by how a front desk really uses them), waiting a short think time, and recording the status and the time.
 * The run ends with the per-endpoint p50 / p95 / p99, the throughput and the error rate, and exits 1 when an endpoint's p95 is over its D14 budget under
 * load or the error rate is over 0.5 % (D22: 99.5 % availability). See docs/operations/slo-and-load-test.md for how to run it on the reference host.
 *
 *   npx tsx scripts/load-test.ts [--base-url http://localhost:5000] [--email pilot.owner@clinic.com] [--password password123]
 *                                [--users 50] [--duration 60] [--ramp 10] [--think-ms 1000]
 *
 * Reads only - it creates and changes nothing. Development / staging tool (`assertNotProduction`): it signs in with ONE account, so the API's per-IP and
 * per-user rate limits apply to the whole run - a 429 is counted as "throttled" (not as a failure) and an endpoint that was mostly throttled fails the run
 * as "no p95"; raise `RATE_LIMIT_API` for the test host (the runbook says how). `scripts/perf-data.ts` generates the dataset it needs; run the API with
 * `CACHE_BYPASS=true` to measure the database (R17) and without it to measure what the clinic will get.
 */
const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

interface Mixed {
  name: string;
  /** Path relative to `/api/v1`; `__PATIENT_ID__` is replaced by a real patient of the dataset. */
  path: (today: string) => string;
  /** D14: 500 ms for every busiest read except the dashboard (1 s) - the p95 the endpoint must keep under load. */
  budgetMs: number;
  weight: number;
}

/** The same reads and budgets as scripts/perf-timing.ts, weighted by use: the board and the search are what a desk does all day. */
const MIX: Mixed[] = [
  { name: 'appointments/today', path: () => '/appointments/today', budgetMs: 500, weight: 30 },
  { name: 'patients/search', path: () => '/patients/search?q=Al-H', budgetMs: 500, weight: 25 },
  { name: 'patients/:id/summary', path: () => '/patients/__PATIENT_ID__/summary', budgetMs: 500, weight: 20 },
  { name: 'appointments (calendar day)', path: (today) => `/appointments?date=${today}`, budgetMs: 500, weight: 10 },
  { name: 'invoices', path: () => '/invoices', budgetMs: 500, weight: 5 },
  { name: 'reports/dashboard', path: () => '/reports/dashboard', budgetMs: 1_000, weight: 5 },
  { name: 'audit-logs', path: () => '/audit-logs', budgetMs: 500, weight: 5 },
];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function main() {
  assertNotProduction('load-test');
  const baseUrl = arg('base-url', 'http://localhost:5000');
  const email = arg('email', 'pilot.owner@clinic.com');
  const password = arg('password', 'password123');
  const users = Math.max(1, Number(arg('users', '50')) || 50);
  const duration = Math.max(5, Number(arg('duration', '60')) || 60);
  const ramp = Math.max(0, Number(arg('ramp', '10')) || 0);
  const thinkMs = Math.max(0, Number(arg('think-ms', '1000')) || 0);
  const apiUrl = (path: string) => `${baseUrl}/api/v1${path}`;

  console.log(`load-test: signing in as ${email} at ${baseUrl}`);
  const login = await fetch(apiUrl('/auth/login'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  if (!login.ok) {
    console.error(`load-test: sign-in failed (${login.status}) - run \`npx tsx scripts/perf-data.ts\` first.`);
    process.exit(1);
  }
  const headers = { Authorization: `Bearer ${((await login.json()) as { data: { token: string } }).data.token}` };
  const sample = (await fetch(apiUrl('/patients/search?q=Al-H'), { headers }).then((r) => r.json())) as { data?: { id: string }[] };
  const patientId = sample.data?.[0]?.id;
  if (!patientId) {
    console.error('load-test: the search sample came back empty - is the dataset seeded? Run `npx tsx scripts/perf-data.ts` first.');
    process.exit(1);
  }

  const today = new Date().toISOString().slice(0, 10);
  const samples: Sample[] = [];
  const startedAt = performance.now();
  const stopAt = startedAt + duration * 1000;
  console.log(`load-test: ${users} users, ${duration} s (ramp ${ramp} s), think time ~${thinkMs} ms - reads only`);

  const user = async (index: number) => {
    await sleep(ramp > 0 ? (ramp * 1000 * index) / users : 0);
    while (performance.now() < stopAt) {
      const step = pickWeighted(MIX, Math.random());
      const url = apiUrl(step.path(today).replace('__PATIENT_ID__', patientId));
      const began = performance.now();
      let status = 0;
      try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
        status = res.status;
        await res.arrayBuffer();
      } catch {
        status = 0;
      }
      samples.push({ endpoint: step.name, ms: performance.now() - began, status });
      if (thinkMs > 0) await sleep(thinkMs * (0.5 + Math.random()));
    }
  };
  await Promise.all(Array.from({ length: users }, (_, i) => user(i)));

  const seconds = (performance.now() - startedAt) / 1000;
  const summary = summarise(samples, seconds);
  console.log(`\nload-test: ${summary.requests} requests in ${seconds.toFixed(1)} s = ${summary.perSecond}/s, ${summary.failed} failed, ${summary.throttled} throttled (429)`);
  console.table(summary.endpoints.map((e) => ({ ...e, budget: MIX.find((m) => m.name === e.endpoint)?.budgetMs })));

  const slo: Slo = { p95BudgetMs: Object.fromEntries(MIX.map((m) => [m.name, m.budgetMs])), maxErrorRate: 0.005, minSamples: 30 };
  const problems = evaluate(summary, slo);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`load-test: ${problem}`);
    process.exit(1);
  }
  console.log(`load-test: ${users} concurrent users - every read within its D14 p95 budget, error rate ${(summary.errorRate * 100).toFixed(2)} % (limit 0.50 %).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
