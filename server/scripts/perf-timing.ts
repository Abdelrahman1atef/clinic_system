import dotenv from 'dotenv';

dotenv.config();

import { assertNotProduction } from '../src/shared/deployment';

/**
 * 026 (T068, R26, D14): times the busiest reads against a running API — `scripts/perf-data.ts` generates the
 * dataset this measures. Signs in once, then calls each endpoint 50 times uncached (the API must run with
 * `CACHE_BYPASS=true`, R17) and prints p50/p95 against the D14 budgets, exiting 1 if any read is over budget.
 *
 *   npx tsx scripts/perf-timing.ts [--base-url http://localhost:5000] [--email pilot.owner@clinic.com]
 *                                  [--password password123] [--calls 50]
 *
 * Development only (`assertNotProduction`) — a diagnostic tool, never meant to run against a live clinic either.
 */

const CALLS = 50;

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

interface Budgeted {
  /** `GET` path, relative to `/api/v1` — a function so a fresh/realistic value (today's date) is read every call. */
  path: () => string;
  budgetMs: number;
}

/** D14: 500 ms for every busiest read except the dashboard (1 s). R26's endpoint list, in that order. */
const ENDPOINTS = (today: string): Record<string, Budgeted> => ({
  'patients/search': { path: () => '/patients/search?q=Al-H', budgetMs: 500 },
  'appointments (calendar day)': { path: () => `/appointments?date=${today}`, budgetMs: 500 },
  'appointments/today': { path: () => '/appointments/today', budgetMs: 500 },
  'patients/:id/summary': { path: () => '/patients/__PATIENT_ID__/summary', budgetMs: 500 },
  invoices: { path: () => '/invoices', budgetMs: 500 },
  'audit-logs': { path: () => '/audit-logs', budgetMs: 500 },
  'reports/dashboard': { path: () => '/reports/dashboard', budgetMs: 1_000 },
});

const percentile = (sorted: number[], p: number): number => {
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
};

async function main() {
  assertNotProduction('perf-timing');
  const baseUrl = arg('base-url', 'http://localhost:5000');
  const email = arg('email', 'pilot.owner@clinic.com');
  const password = arg('password', 'password123');
  const calls = Number(arg('calls', String(CALLS))) || CALLS;
  const apiUrl = (path: string) => `${baseUrl}/api/v1${path}`;

  console.log(`perf-timing: signing in as ${email} at ${baseUrl}`);
  const loginRes = await fetch(apiUrl('/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!loginRes.ok) {
    console.error(`perf-timing: sign-in failed (${loginRes.status}) — run \`npx tsx scripts/perf-data.ts\` first.`);
    process.exit(1);
  }
  const loginBody = (await loginRes.json()) as { data: { token: string } };
  const token = loginBody.data.token;
  const headers = { Authorization: `Bearer ${token}` };

  // A real patient id from the dataset, for `/patients/:id/summary` — the first search hit.
  const sample = await fetch(apiUrl('/patients/search?q=Al-H'), { headers }).then((r) => r.json() as Promise<{ data: { id: string }[] }>);
  const patientId = sample.data[0]?.id;
  if (!patientId) {
    console.error('perf-timing: the search sample came back empty — is the dataset seeded? Run `npx tsx scripts/perf-data.ts` first.');
    process.exit(1);
  }

  const today = new Date().toISOString().slice(0, 10);
  const endpoints = ENDPOINTS(today);
  const results: { name: string; p50: number; p95: number; budgetMs: number; over: boolean }[] = [];

  for (const [name, { path, budgetMs }] of Object.entries(endpoints)) {
    const url = apiUrl(path().replace('__PATIENT_ID__', patientId));
    const timingsMs: number[] = [];
    for (let i = 0; i < calls; i += 1) {
      const started = performance.now();
      const res = await fetch(url, { headers });
      const ms = performance.now() - started;
      if (!res.ok) {
        console.error(`perf-timing: ${name} answered ${res.status} — ${await res.text()}`);
        process.exit(1);
      }
      await res.arrayBuffer(); // drain the body: close to what a real client waits on
      timingsMs.push(ms);
    }
    const sorted = [...timingsMs].sort((a, b) => a - b);
    const p50 = Math.round(percentile(sorted, 50));
    const p95 = Math.round(percentile(sorted, 95));
    const over = p95 > budgetMs;
    results.push({ name, p50, p95, budgetMs, over });
    console.log(`${over ? 'OVER BUDGET' : 'ok'.padEnd(11)} ${name.padEnd(28)} p50 ${String(p50).padStart(5)} ms  p95 ${String(p95).padStart(5)} ms  (budget ${budgetMs} ms)`);
  }

  console.log('\nperf-timing summary (ms, p50 / p95 vs budget):');
  console.table(results);

  const anyOver = results.some((r) => r.over);
  if (anyOver) {
    console.error('perf-timing: one or more reads are over budget.');
    process.exit(1);
  }
  console.log('perf-timing: every read is within its D14 budget.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
