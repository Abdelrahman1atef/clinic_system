import { logger } from '../../config/logger';
import { tryLock, unlock } from '../../shared/lock';

/**
 * 034 (MVP v1.30 §25 L3, L8–L9, L11, L17): the daily lifecycle run — every step runs even when an earlier one fails,
 * each step reports its own counts, and a step handles its organisations one at a time. Steps register here from their
 * modules (export cleanup, deletions and reminders, data-request reminders, domain re-checks) so this file imports none
 * of them and a module never imports the run.
 */
export type LifecycleStep = (now: Date) => Promise<Record<string, number>>;

const steps = new Map<string, LifecycleStep>();

export const registerLifecycleStep = (name: string, step: LifecycleStep): void => {
  steps.set(name, step);
};

export const registeredSteps = (): string[] => [...steps.keys()];

/** The export builder the queue's `export` job runs (registered by the export module). */
type ExportRunner = (exportId: string) => Promise<unknown>;
let runner: ExportRunner | null = null;
export const registerExportRunner = (fn: ExportRunner): void => {
  runner = fn;
};
export const exportRunner = (): ExportRunner | null => runner;

/** One run at a time across processes (the 01:40 job and `lifecycle-tick` by hand): a deletion must never run twice. */
const LOCK_KEY = 'lifecycle:run:lock';
const LOCK_MS = 6 * 60 * 60 * 1000;

export const runLifecycle = async (now: Date = new Date()): Promise<Record<string, Record<string, number> | { error: string }>> => {
  const token = await tryLock(LOCK_KEY, LOCK_MS);
  if (!token) {
    logger.warn('Lifecycle run skipped: another run is in progress');
    return { run: { busy: 1 } };
  }
  try {
    const result: Record<string, Record<string, number> | { error: string }> = {};
    for (const [name, step] of steps) {
      try {
        result[name] = await step(now);
      } catch (err) {
        logger.error('Lifecycle step failed', { step: name, error: (err as Error).message });
        result[name] = { error: (err as Error).message.slice(0, 200) };
      }
    }
    return result;
  } finally {
    await unlock(LOCK_KEY, token).catch(() => undefined);
  }
};
