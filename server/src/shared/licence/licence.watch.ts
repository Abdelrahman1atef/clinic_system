import {
  type LicenceAssessment,
  type LicenceWarning,
  type LocalIdentity,
} from './licence.rules';
import { evaluate, recordSeen, recordWarningGiven, readWarningsGiven } from './licence.store';

/**
 * The loop around the file: look at the licence when the server starts, and again on a schedule.
 *
 * Two things happen on every look, in this order and for these reasons:
 *
 *  1. **the clock is recorded**, before the licence is read. The record is what a wound-back clock is measured against, so it has to be written by
 *     the machine that is running, not by the machine that is licensed - and it has to be written even when the licence file is missing, because a
 *     clinic that has not renewed is exactly the clinic whose clock is worth remembering.
 *  2. **the Owner is warned once per window.** The assessment says which window the machine is in; this decides whether that window has already been
 *     shown. A warning repeated every six hours for a month is a warning that gets closed without being read, and the second one - a week out - is
 *     the one that has to still mean something.
 *
 * What this deliberately does not do: it never closes anything. The gates come from `assess`, the state is reported, and the three things that read
 * the two gates - updates and cloud backup - decide what they do with them. A watcher that enforced would be a second enforcement point, and
 * the two would drift.
 */

/** Six hours: long enough that a clinic's machine is not reading its own disk all day, short enough that a warning appears on the day it is due. */
export const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface LicenceWatchInput {
  dataRoot: string;
  /** This installation's identity, or null on a machine that never minted one. */
  identity: LocalIdentity | null;
  vendorPublicKey: string;
  /** The machine's clock, injected so the schedule can be read in a test without waiting for it. */
  now: () => Date;
  intervalMs?: number;
  /** Every look, whether or not anything changed: the server keeps this as the current answer. */
  onAssessment: (assessment: LicenceAssessment) => void;
  /** A warning window the Owner has not been shown yet. */
  onWarning: (assessment: LicenceAssessment, warning: Exclude<LicenceWarning, 'none'>) => void;
  /** One line per look, for the log a clinic's machine keeps in `Logs\`. */
  logger?: (event: { state: LicenceAssessment['state']; reason: string }) => void;
  /** Injected in tests; the process's own timers in production. */
  schedule?: (run: () => void, intervalMs: number) => () => void;
}

export interface LicenceWatch {
  /** The answer as of the last look. */
  current: () => LicenceAssessment | null;
  /** Look now - after an import, and on the first start. */
  tick: () => LicenceAssessment;
  stop: () => void;
}

/**
 * Starts the watch. The first look happens before this returns, so a server that starts and then crashes still wrote its clock record and still
 * answered its gates for as long as it ran.
 */
export const startLicenceWatch = (input: LicenceWatchInput): LicenceWatch => {
  let latest: LicenceAssessment | null = null;
  const intervalMs = input.intervalMs ?? DEFAULT_INTERVAL_MS;
  const schedule =
    input.schedule ??
    ((run, every) => {
      const timer = setInterval(run, every);
      // A licence check must never be the reason a server keeps a process alive, nor the reason it exits: the timer is not referenced.
      if (typeof timer.unref === 'function') timer.unref();
      return () => clearInterval(timer);
    });

  const tick = (): LicenceAssessment => {
    const now = input.now();
    recordSeen(input.dataRoot, now);
    const assessment = evaluate({ dataRoot: input.dataRoot, identity: input.identity, vendorPublicKey: input.vendorPublicKey, now });
    latest = assessment;
    input.logger?.({ state: assessment.state, reason: assessment.reason });
    // One word per window, and the record is cleared when a renewal is imported - the store owns that, because the import is the moment a new period
    // begins and the payload is the only thing that knows it. A renewal that did not clear would leave both windows spent for the rest of the
    // installation's life, and the clinic would meet the end of its period in silence.
    const windowKey = assessment.warning;
    if (assessment.warning !== 'none' && !readWarningsGiven(input.dataRoot).includes(windowKey)) {
      recordWarningGiven(input.dataRoot, windowKey);
      input.onWarning(assessment, assessment.warning);
    }
    input.onAssessment(assessment);
    return assessment;
  };

  tick();
  const stop = schedule(() => {
    tick();
  }, intervalMs);
  return { current: () => latest, tick, stop };
};
