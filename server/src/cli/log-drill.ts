/**
 * 029 (FR-027, contracts/endpoints.md): the logging drill from a script. With `LOG_DRILL_TOKEN` it calls the
 * platform's `POST /platform/health/log-drill` (an operator token, step-up already satisfied); without it — only in
 * development or staging — it writes the `drill.error` line itself, in a fresh context. Either way it then polls the
 * log store's query API for the reference until found or 60 seconds pass. Compiled as `dist/cli/log-drill.js`.
 *
 *   --errors <n>   development/staging only: also writes n real (non-synthetic) test errors over about 2 minutes,
 *                  to fire the error-spike alert in a drill (quickstart §5)
 */
import { env, isDevelopment } from '../config/env';
import { logEvent } from '../shared/log/events';
import { newReference, runWithContext } from '../shared/request-context';

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 60_000;
const ERROR_SPIKE_WINDOW_MS = 120_000;

export class LogDrillRefusal extends Error {}

/** Writes the line directly — only reached outside production, when there is no operator token to call through. */
const writeLocally = (): string => {
  const reference = newReference();
  runWithContext({ requestId: reference }, () => logEvent('drill.error', { requested_by: 'script' }));
  return reference;
};

/** Runs the drill: through the platform route when `LOG_DRILL_TOKEN` is set, else locally in dev/staging only. */
export const runDrill = async (baseUrl: string): Promise<string> => {
  if (env.LOG_DRILL_TOKEN) {
    const res = await fetch(`${baseUrl}/api/v1/platform/health/log-drill`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.LOG_DRILL_TOKEN}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) throw new LogDrillRefusal(`the platform refused the drill (${res.status})`);
    const body = (await res.json()) as { data?: { reference?: string } };
    const reference = body.data?.reference;
    if (!reference) throw new LogDrillRefusal('no reference in the platform’s answer');
    return reference;
  }
  if (env.APP_ENV === 'production') {
    throw new LogDrillRefusal('LOG_DRILL_TOKEN is required in production — run the drill from the console instead');
  }
  return writeLocally();
};

/** Queries the store for `reference`, retrying every 2 s for up to 60 s. Resolves with the seconds it took. */
export const waitForReference = async (
  queryUrl: string,
  reference: string,
  { intervalMs = POLL_INTERVAL_MS, timeoutMs = POLL_TIMEOUT_MS }: { intervalMs?: number; timeoutMs?: number } = {}
): Promise<number> => {
  const startedAt = Date.now();
  const query = encodeURIComponent(`{service="api"} | json | reference="${reference}"`);
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const res = await fetch(`${queryUrl.replace(/\/$/, '')}/loki/api/v1/query_range?query=${query}&limit=1`);
      if (res.ok) {
        const body = (await res.json()) as { data?: { result?: unknown[] } };
        if ((body.data?.result?.length ?? 0) > 0) return Math.round((Date.now() - startedAt) / 1000);
      }
    } catch {
      // the store may still be starting; keep polling until the timeout
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new LogDrillRefusal(`not found within ${Math.round(timeoutMs / 1000)} s`);
};

/** `--errors <n>`: development/staging only — real (non-synthetic) test errors spread over ~2 minutes, for the alert drill. */
export const writeSpikeErrors = async (count: number): Promise<void> => {
  if (env.APP_ENV === 'production') throw new LogDrillRefusal('the error-spike drill never runs in production');
  const delayMs = ERROR_SPIKE_WINDOW_MS / Math.max(count, 1);
  for (let i = 0; i < count; i++) {
    runWithContext({ requestId: newReference() }, () => {
      logEvent('http.error', { method: 'GET', route: '/drill/spike', status: 500, error_class: 'DrillError', error_message: `spike test error ${i + 1}/${count}` });
    });
    if (i < count - 1) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
};

const argValue = (flag: string): string | undefined => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const main = async () => {
  const errors = argValue('--errors');
  if (errors) {
    const count = Number(errors);
    if (!Number.isInteger(count) || count < 1) throw new LogDrillRefusal('--errors must be a positive whole number');
    console.log(`writing ${count} spike test errors over ~2 minutes (development/staging only)…`);
    await writeSpikeErrors(count);
    console.log('done');
    return;
  }
  const baseUrl = argValue('--base-url') ?? (isDevelopment ? `http://localhost:${env.PORT}` : '');
  if (!baseUrl) throw new LogDrillRefusal('--base-url is required outside development');
  const reference = await runDrill(baseUrl);
  console.log(`drill written, reference ${reference} — polling ${env.LOKI_QUERY_URL}…`);
  const seconds = await waitForReference(env.LOKI_QUERY_URL, reference);
  console.log(`found in ${seconds} s`);
};

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(`log drill failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
