import fs from 'fs';
import { env } from '../../config/env';
import { logEvent } from './events';
import { queueCounts as defaultQueueCounts } from '../queue';

const DEFAULT_INTERVAL_MS = 60_000;

let timer: NodeJS.Timeout | undefined;
let startedAt: number | undefined;
/** The last disk reading — read in the background so a slow disk never delays or stops the heartbeat. */
let diskFreePct: number | null = null;
/** Bumped by every start and stop, so a reading from an earlier run never lands in this one. */
let generation = 0;

export interface HeartbeatOptions {
  intervalMs?: number;
  /** Overridable for tests; defaults to the real per-queue backlog counts. */
  queueCounts?: () => Promise<Record<string, unknown>>;
  /** Overridable for tests; defaults to the free share of the disk that holds the uploads folder. */
  diskFreePct?: () => Promise<number | null>;
}

/**
 * 043 (audit 2026-10-25 OPS-01): the free share (%) of the disk holding `UPLOAD_DIR` — on a single-VM pilot the same disk
 * as the database and backup volumes — for the `obs-disk-low` alert. One decimal place.
 */
const uploadsDiskFreePct = async (): Promise<number | null> => {
  const stats = await fs.promises.statfs(env.UPLOAD_DIR);
  return stats.blocks > 0 ? Math.round((stats.bavail / stats.blocks) * 1000) / 10 : null;
};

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
  const readDisk = options.diskFreePct ?? uploadsDiskFreePct;
  const run = generation;
  const refreshDisk = () => {
    void readDisk().then(
      (pct) => {
        if (run === generation) diskFreePct = pct;
      },
      () => {
        if (run === generation) diskFreePct = null;
      },
    );
  };
  diskFreePct = null;
  refreshDisk();
  timer = setInterval(() => {
    void readCounts()
      .catch(() => ({}))
      .then((queues) => {
        // 044 (audit OPS-01): the longest waiting queue, for obs-queue-backlog (the per-queue counts stay in `queues`).
        const queue_waiting_max = Object.values(queues).reduce<number>((max, counts) => {
          const waiting = (counts as { waiting?: unknown } | null)?.waiting;
          return typeof waiting === 'number' && waiting > max ? waiting : max;
        }, 0);
        logEvent('app.heartbeat', { uptime_s: Math.round((Date.now() - (startedAt ?? Date.now())) / 1000), queues, disk_free_pct: diskFreePct, queue_waiting_max });
        refreshDisk();
      });
  }, interval);
  timer.unref?.();
  return stopHeartbeat;
};

export const stopHeartbeat = (): void => {
  generation += 1;
  if (timer) clearInterval(timer);
  timer = undefined;
};
