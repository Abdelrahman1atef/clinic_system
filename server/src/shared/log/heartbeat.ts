import { logEvent } from './events';
import { queueCounts as defaultQueueCounts } from '../queue';

const DEFAULT_INTERVAL_MS = 60_000;

let timer: NodeJS.Timeout | undefined;
let startedAt: number | undefined;

export interface HeartbeatOptions {
  intervalMs?: number;
  /** Overridable for tests; defaults to the real per-queue backlog counts. */
  queueCounts?: () => Promise<Record<string, unknown>>;
}

/**
 * 029 (R16, FR-024): writes `app.heartbeat` every minute — the signal the `obs-logs-stopped` alert watches instead
 * of raw traffic, so a quiet night never fires it. `synthetic: true` keeps it out of error-rate and dashboard
 * figures. Failure-tolerant: a Redis outage never stops the heartbeat itself, it only empties `queues`.
 */
export const startHeartbeat = (options: HeartbeatOptions = {}): (() => void) => {
  stopHeartbeat();
  startedAt = Date.now();
  const interval = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const readCounts = options.queueCounts ?? defaultQueueCounts;
  timer = setInterval(() => {
    void readCounts()
      .catch(() => ({}))
      .then((queues) => {
        logEvent('app.heartbeat', { uptime_s: Math.round((Date.now() - (startedAt ?? Date.now())) / 1000), queues });
      });
  }, interval);
  timer.unref?.();
  return stopHeartbeat;
};

export const stopHeartbeat = (): void => {
  if (timer) clearInterval(timer);
  timer = undefined;
};
