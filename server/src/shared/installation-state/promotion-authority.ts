/**
 * T132 (079 WP-04): the promotion epoch - a host that is no longer the clinic's authority refuses to write.
 *
 * The cutover is one-way and the plan refuses two writable authorities (`master-plan-r3.md` §19.5). Stopping the replacement's services is not
 * the same fact as the old host being unable to write: a stopped service is a fact about a machine this check can reach, and a machine that is
 * off, unplugged or on another desk answers nothing at all. `server/src/cli/update/fence.ts` already says so in its own answer, deliberately.
 *
 * So this module answers the other question: **is this installation still the clinic's authority?** It compares the epoch this host holds with
 * the epoch an authority record says the clinic is at.
 *
 * **What it does not do, and must not pretend to.** The record cannot be read from this host's own database: that database is a consistent
 * snapshot of an earlier moment, so a returning host reads its own 4, compares it with its own 4, and passes - the guard failing the one host
 * it exists for. Where the record comes from is `AuthoritySource` below, and it is deliberately not decided here: the workstation, the platform
 * and a shared data root are all open under OD-33, and a rotated host certificate may make the epoch unnecessary for workstations entirely.
 * Until that lands, this module is a rule with a seam, not a guard with a source, and nothing wires it into the request path.
 *
 * The direction of a failed read is not open: where isolation is uncertain, the clinic serves reads and refuses writes and escalates
 * (§19.6). A lookup that failed is never evidence that this host is current. Both sides have agreed that reading, and `fence.ts` already
 * applies the same rule to `sc.exe`.
 *
 * **What the refusal claims, and what it must never claim.** It says this host is not writing. It does **not** say the other host has been
 * stopped: §19.5 (`master-plan-r3.md:1866`) is explicit that where the previous host cannot be contacted, an immediate remote fence must not
 * be claimed. The two sentences are different, and the wording a person at the clinic reads keeps them apart.
 */

/**
 * Where the authority record comes from. One method, so the choice of source is one edit and not a hunt.
 *
 * A source answers with the clinic's current epoch, or with the reason it could not answer. It must **not** memoise across a write: a record
 * read once and cached is the same failure as the installation-state cache in `installation-state.repository.ts` (`CACHE_MS = 30_000`), which
 * gives a demoted host up to half a minute of writes after its own demotion. That is why this is a function and not a value.
 */
export type AuthoritySource = () => Promise<AuthorityLookup>;

export type AuthorityLookup =
  | { kind: 'answered'; epoch: number }
  | { kind: 'failed'; detail: string };

/** What the comparison found. `current` is the only answer that permits a write. */
export type AuthorityReading =
  | { kind: 'current'; epoch: number }
  | { kind: 'behind'; heldEpoch: number; clinicEpoch: number }
  | { kind: 'ahead'; heldEpoch: number; clinicEpoch: number }
  | { kind: 'unreadable'; detail: string };

/**
 * Compare this host's epoch with the clinic's.
 *
 * Above the clinic's epoch refuses as well as below it: a host holding a number the clinic has never reached cannot know it is current, and
 * guessing between "I am ahead because the promotion is not visible yet" and "I am a copy from a future that never happened" is exactly what
 * this rule exists to remove.
 */
export const readAuthority = (heldEpoch: number, lookup: AuthorityLookup): AuthorityReading => {
  if (lookup.kind === 'failed') return { kind: 'unreadable', detail: lookup.detail };
  if (heldEpoch === lookup.epoch) return { kind: 'current', epoch: heldEpoch };
  return heldEpoch < lookup.epoch
    ? { kind: 'behind', heldEpoch, clinicEpoch: lookup.epoch }
    : { kind: 'ahead', heldEpoch, clinicEpoch: lookup.epoch };
};

const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'];

/** True when the method writes. An unknown verb is not a licence to mutate, the same rule the recovery freeze follows. */
export const writes = (method: string): boolean => !READ_METHODS.includes(method.toUpperCase());

/**
 * The refusal for a request, or null.
 *
 * `code` is the stable key a client localises; `sentence` is what a person at the clinic reads, and it is written here rather than composed
 * from codes because the three cases need three different sentences, not one sentence with a different number in it. The wording is the
 * design's, and it names the installation's epoch, the clinic's epoch, and what restores the machine - a refusal that does not say what to do
 * is the failure this task exists to avoid.
 */
export interface PromotionRefusal {
  status: number;
  code: 'errors.promotion_behind' | 'errors.promotion_ahead' | 'errors.promotion_authority_unreadable';
  sentence: string;
}

export const promotionRefusal = (reading: AuthorityReading, method: string): PromotionRefusal | null => {
  if (!writes(method)) return null;
  switch (reading.kind) {
    case 'current':
      return null;
    case 'behind':
      return {
        status: 503,
        code: 'errors.promotion_behind',
        sentence:
          `This computer is no longer the clinic's main computer. It holds move number ${reading.heldEpoch}; the clinic has been moved ` +
          `${reading.clinicEpoch} times. Writes are refused here, so nothing on this computer can change. This says this computer is not ` +
          'writing; it does not say the other computer has been stopped. To use this computer again, restore the clinic onto it from its most ' +
          'recent backup and activate it, or move the clinic back to it. Reading still works.',
      };
    case 'ahead':
      return {
        status: 503,
        code: 'errors.promotion_ahead',
        sentence:
          `This computer says it holds move number ${reading.heldEpoch}, and the clinic's records say they have been moved ` +
          `${reading.clinicEpoch} times. That cannot both be true, so this computer cannot tell whether it is the clinic's main computer. ` +
          'Writes are refused until an operator checks which computer holds the clinic. Reading still works.',
      };
    case 'unreadable':
      return {
        status: 503,
        code: 'errors.promotion_authority_unreadable',
        sentence:
          'This computer could not ask the clinic how many times it has been moved, so it cannot tell whether it is still the clinic\'s ' +
          'main computer. Writes are refused until the record can be read. This is not a statement that this computer is current, and it is ' +
          'not a statement that the other computer has been stopped. Reading still works.',
      };
  }
};

/**
 * The whole rule, in one call: ask the source, compare, refuse or allow.
 *
 * This is the one named place the failed-read policy lives - the source, the comparison, the words and the status are all reachable from
 * here - so a decision that lands differently under OD-33 is one edit rather than a search through the request path. It is not wired into
 * `middleware/auth.middleware.ts` yet, and it must not be until `AuthoritySource` has a source that a returning host cannot rewrite locally:
 * wiring it with no source would make every clinic read-only, and wiring it with this host's own database would pass the host it exists for.
 */
export const checkAuthority = async (heldEpoch: number, source: AuthoritySource, method: string): Promise<PromotionRefusal | null> => {
  let lookup: AuthorityLookup;
  try {
    lookup = await source();
  } catch (error) {
    lookup = { kind: 'failed', detail: error instanceof Error ? error.message : String(error) };
  }
  return promotionRefusal(readAuthority(heldEpoch, lookup), method);
};
