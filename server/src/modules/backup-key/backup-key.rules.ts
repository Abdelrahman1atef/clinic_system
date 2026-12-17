/**
 * T038-02 (079 WP-05): the rules of the custody record, kept free of Prisma so they can be argued with directly.
 *
 * Two categories, never merged: `proven` is what this installation checked itself (the recipient it encrypts to, whether that matches what the
 * backups were written with, whether a recovery was performed), `attested` is what the clinic says (a second copy, where it is, who holds each
 * copy, when it was last checked). The product cannot verify a drawer, and a screen that showed an attested fact as a checked one would be the
 * defect this split exists to prevent.
 */
/** How far ahead of now a recorded drill may be before it is refused as a wrong clock rather than a recovery. */
export const DRILL_SKEW_MS = 5 * 60 * 1000;

export type CustodyKind = 'established' | 'change' | 'drill' | 'lost';

export interface CustodyRow {
  kind: CustodyKind;
  recipient: string;
  previous_recipient: string | null;
  approver_one: string | null;
  approver_two: string | null;
  reason: string | null;
  proven_recipient_matches_env: boolean | null;
  proven_drill_at: Date | null;
  attested_second_copy: boolean | null;
  attested_second_copy_place: string | null;
  attested_holder_primary: string | null;
  attested_holder_second: string | null;
  attested_checked_at: Date | null;
}

export interface CustodyInput {
  recorded_by: string;
  recipient: string;
  kind: CustodyKind;
  previous_recipient?: string | null;
  approver_one?: string | null;
  approver_two?: string | null;
  reason?: string | null;
  proven_drill_at?: Date | null;
  attested_second_copy?: boolean | null;
  attested_second_copy_place?: string | null;
  attested_holder_primary?: string | null;
  attested_holder_second?: string | null;
  attested_checked_at?: Date | null;
}

/** What a refusal says. Codes, not sentences: the caller translates them (the app's rule for every validator). */
export type CustodyRefusal =
  | 'approvers-required'
  | 'approvers-must-differ'
  | 'previous-recipient-required'
  | 'drill-time-required'
  | 'reason-required'
  | 'recipient-required'
  | 'recorded-by-required'
  | 'drill-in-future';

/**
 * A change of custody is the thing the owner asked to be authorized by two named people. This refuses anything else before the database does:
 * the same person twice is one person, and a change that does not name what it replaced cannot be reviewed by whoever reads it later.
 */
export const check = (input: CustodyInput): CustodyRefusal | null => {
  if (!input.recorded_by?.trim()) return 'recorded-by-required';
  if (!input.recipient?.trim()) return 'recipient-required';
  if (input.kind === 'change') {
    const one = input.approver_one?.trim() ?? '';
    const two = input.approver_two?.trim() ?? '';
    if (!one || !two) return 'approvers-required';
    if (one.toLowerCase() === two.toLowerCase()) return 'approvers-must-differ';
    if (!input.previous_recipient?.trim()) return 'previous-recipient-required';
  }
  if (input.kind === 'drill' && !input.proven_drill_at) return 'drill-time-required';
  // A drill in the future is a clock that is wrong, not a recovery. The skew allowance is small on purpose: an installation whose clock is minutes
  // off is worth knowing about, and a drill dated 2030 would otherwise sit on the screen as proof that the backups open.
  if (input.proven_drill_at && input.proven_drill_at.getTime() > Date.now() + DRILL_SKEW_MS) return 'drill-in-future';
  if (input.kind === 'lost' && !input.reason?.trim()) return 'reason-required';
  return null;
};

export type CustodyState = 'held' | 'unverified' | 'lost';

export interface CustodyView {
  state: CustodyState;
  /** What this installation can prove. Every field may be null, and null means "we did not check", not "no". */
  proven: {
    recipient: string | null;
    recipient_matches_backup_env: boolean | null;
    recovery_performed_at: string | null;
  };
  /** What the clinic is telling it. A `null` on any field means the clinic has not said; `false` is a real answer the clinic gave. */
  attested: {
    second_copy: boolean | null;
    second_copy_place: string | null;
    holder_primary: string | null;
    holder_second: string | null;
    checked_at: string | null;
  };
  /** The newest record of each kind that matters, so the screen can explain how it got here. */
  last_change_at: string | null;
  last_drill_at: string | null;
  lost_reason: string | null;
}

const iso = (d: Date | null | undefined): string | null => (d ? new Date(d).toISOString() : null);

/**
 * The current view, from the history (newest first). `lost` is decided by the newest row of any kind: once the clinic records that every copy is
 * gone, nothing older can contradict it, and a later `established` row is a new key rather than a recovery of the old one.
 */
export const view = (history: readonly (CustodyRow & { recorded_at?: Date })[]): CustodyView => {
  const newest = history[0] ?? null;
  const lastChange = history.find((row) => row.kind === 'change' || row.kind === 'established') ?? null;
  /**
   * A drill counts for the recipient it was recorded against, and only that one. Two rules follow, and both were defects before they were written
   * down: a `--drill-at` on the `established` row the installer records is a drill (the run sheet tells them to record it that way, so the view has
   * to read it there), and a drill for a key that has since been replaced proves nothing about the new one - `held` must not outlive the key it was
   * proved for.
   */
  const currentRecipient = newest?.recipient ?? null;
  const drill = history.find((row) => row.proven_drill_at && row.recipient === currentRecipient) ?? null;
  const lost = newest?.kind === 'lost' ? newest : null;
  const state: CustodyState = lost ? 'lost' : drill && drill.proven_drill_at ? 'held' : 'unverified';
  return {
    state,
    proven: {
      recipient: newest?.recipient ?? null,
      recipient_matches_backup_env: newest?.proven_recipient_matches_env ?? null,
      recovery_performed_at: iso(drill?.proven_drill_at ?? null),
    },
    attested: {
      second_copy: newest?.attested_second_copy ?? null,
      second_copy_place: newest?.attested_second_copy_place ?? null,
      holder_primary: newest?.attested_holder_primary ?? null,
      holder_second: newest?.attested_holder_second ?? null,
      checked_at: iso(newest?.attested_checked_at ?? null),
    },
    last_change_at: iso(lastChange?.recorded_at ?? null),
    last_drill_at: iso(drill?.proven_drill_at ?? null),
    lost_reason: lost?.reason ?? null,
  };
};
