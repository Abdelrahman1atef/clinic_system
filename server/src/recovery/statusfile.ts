/**
 * The one file the product reads: what the recovery service knows, in the shape a screen needs.
 *
 * It exists so the API does not have to read the service's state file. The state is the service's own memory - it carries the schedule, the skips, the
 * rehearsal record and the target's presence - and a screen has no business depending on all of it, nor on the service's freedom to change it. This is a
 * published contract with a version, written after every attempt and every answered request, and it is the only thing the API's account is granted read
 * on.
 *
 * Two rules from the boundary document are enforced by its shape:
 *
 *   - the last successful backup carries its own destination and scope, taken from that run's record. The current setting is a different field and is
 *     never used to describe a past run;
 *   - an unreadable status is a state of its own. There is no "assume healthy" and no "assume failed": a file that is missing and a file that cannot be
 *     read are reported as exactly that.
 */

import fs from 'fs';
import path from 'path';

import type { RestoreView } from './restore';
import type { AppliedSettings, Attempt, KeyCheck, Rehearsal, RecoveryState, RetentionRecord, Verdict } from './state';

export const PRODUCT_STATUS_VERSION = 1;

/**
 * Published under its own directory so the grant can be a directory grant. `Recovery` itself holds the state, the rehearsals and the queue and stays closed
 * to everything but the service; `Recovery\published` holds exactly what the product is meant to read, and the API is granted read on that directory and
 * nothing above it.
 */
export const PRODUCT_STATUS_DIRECTORY = 'published';
export const PRODUCT_STATUS_FILE_NAME = 'status.json';

export interface ProductStatus {
  version: number;
  written_at: string;
  installation_id: string | null;
  service: {
    started_at: string | null;
    last_tick_at: string | null;
    /**
     * The account the service is actually running as, read from the process's own identity at startup rather than from the account it was configured
     * with. A service definition that names an account is not evidence that the process runs as it; this is.
     */
    account: string | null;
  };
  verdict: Verdict;
  reasons: string[];
  settings: AppliedSettings;
  last_attempt: Attempt | null;
  last_success: Attempt | null;
  last_failure: Attempt | null;
  consecutive_failures: number;
  key: KeyCheck | null;
  rehearsal: Rehearsal | null;
  next_due_at: string | null;
  requests: RecoveryState['requests'];
  /**
   * T092 (#600): the restore in flight, or the last one this installation ran - with who asked, from which backup, what phase it reached, and what is
   * left to do when it did not complete. Null on an installation that has never restored.
   */
  restore: RestoreView | null;
  /**
   * #960: what the backup disk keeps - the counts, the dates kept and every removal with its reason. The screen shows it before a clinic needs it,
   * because "how far back can we go" is a question about the safety net and not a diagnostic.
   */
  retention: RetentionRecord | null;
}

export interface ProductStatusRead {
  status: ProductStatus | null;
  readable: boolean;
  missing: boolean;
  error: string | null;
}

export const productStatusDirectory = (recoveryDir: string): string => path.join(recoveryDir, PRODUCT_STATUS_DIRECTORY);
export const productStatusPath = (recoveryDir: string): string => path.join(productStatusDirectory(recoveryDir), PRODUCT_STATUS_FILE_NAME);

export const buildProductStatus = (input: {
  state: RecoveryState;
  verdict: Verdict;
  reasons: string[];
  account: string | null;
  now: Date;
  restore: RestoreView | null;
}): ProductStatus => ({
  version: PRODUCT_STATUS_VERSION,
  written_at: input.now.toISOString(),
  installation_id: input.state.installation_id,
  service: {
    started_at: input.state.service_started_at,
    last_tick_at: input.state.last_tick_at,
    account: input.account,
  },
  verdict: input.verdict,
  reasons: input.reasons,
  settings: input.state.settings,
  last_attempt: input.state.last_attempt,
  last_success: input.state.last_success,
  last_failure: input.state.last_failure,
  consecutive_failures: input.state.consecutive_failures,
  key: input.state.key_check,
  rehearsal: input.state.rehearsal,
  next_due_at: input.state.schedule.next_due_at,
  requests: input.state.requests,
  restore: input.restore,
  retention: input.state.retention,
});

/** Temp-then-rename, like every other file the service publishes: a reader sees the previous document or this one, never half of one. */
export const writeProductStatus = (file: string, status: ProductStatus): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(status, null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, file);
};

export const readProductStatus = (file: string): ProductStatusRead => {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { status: null, readable: false, missing: true, error: `${file} does not exist yet` };
    return { status: null, readable: false, missing: false, error: `${file} could not be read: ${(error as Error).message}` };
  }
  try {
    const parsed = JSON.parse(raw) as ProductStatus;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== PRODUCT_STATUS_VERSION) {
      return { status: null, readable: false, missing: false, error: `${file} is not a version ${PRODUCT_STATUS_VERSION} status document` };
    }
    return { status: parsed, readable: true, missing: false, error: null };
  } catch (error) {
    return { status: null, readable: false, missing: false, error: `${file} could not be parsed: ${(error as Error).message}` };
  }
};
