/**
 * T132 (079 WP-04), slice 3: the activation cites the transfer, and the two promises stay apart.
 *
 * The promotion makes a replacement the clinic's authority. Activation is the step after it: the operator declares the replacement live, and
 * the record has to say **under what authority**. Two things both legitimately make a machine live - a restore onto the computer the clinic came
 * from, where nothing moved, and a move to a replacement - and the fact that tells them apart is whether this machine holds the key for the
 * identity the restored data carries. Not a flag: a flag can be left out, and a gate a caller skips by omission is not a gate.
 *
 * **The path is decided once, here, and everything downstream uses that decision.** `activationEvidence` returns a `mode` - `same-host`, `move`,
 * or one of the refusals - and the repository validates, writes and reports from it. The earlier version decided the path twice: the refusal read
 * the data, and the write read the presence of `--transfer`, so a same-host restore that cited a transfer was written as a move and recorded a
 * downtime for a move that did not happen. One decision, one place.
 *
 *  1. **The evidence is three facts, and they are not interchangeable.** No key offered, a key named that cannot be read, and a key that was read
 *     and does not match are three different answers. The first two say nothing about whose data this is, so they get their own sentences; only a
 *     key that was read and does not match means another computer.
 *  2. **A move needs a completed transfer of that move.** The refusal names the state it found - `requested`, `approved` or `abandoned` - because
 *     "not completed" leaves an operator with nothing to check, and the three need three different actions.
 *  3. **Completion is not isolation.** A row that says `completed` records that the clinic changed hands in the database and nothing about whether
 *     the old machine stopped writing. A record with no observed isolation - no fence instant, and no operator attestation - cannot be activated.
 *     An operator who states that they isolated the old machine is recorded as an **attestation**: a named person, when they said it, and what
 *     they did. The downtime stays unknown for that record, because nobody observed the moment the old host stopped - an absent figure is honest
 *     where one inferred from `completed_at` would look measured and be assumed. Who may attest is OD-33's question, which is open.
 *  4. **The two numbers are two promises.** Downtime runs from the fence closing to the replacement serving; backup age is how old the recovery
 *     point was when the transfer started. They are computed and stored separately, and a case asserts their magnitudes rather than that the
 *     fields differ.
 *
 * **What this does not do.** It does not check that the old host is stopped - nothing here can, and §19.5 (`master-plan-r3.md:1866`) forbids
 * claiming it. It does not authenticate the operator: the row records a name it cannot verify, which is the decision recorded in
 * `recovery-activate` since 2026-12-17. And it cannot verify that the transfer's destination is this computer: the restore replaced this
 * machine's identity row with the source's, so the restored data has no name for the machine it is running on. What it can check is that the
 * destination is not the computer the data is already from, which is the one contradiction the data itself exposes; the destination proper is
 * established by the promotion, which compares the record against the machine performing it (`promotion.ts:114`).
 */

import type { TransferState } from './installation-transfer';

export interface ActivationTransfer {
  id: string;
  /**
   * The computer the clinic came from. On a move the restored data is that computer's, so this is the end of the transfer the data can be
   * checked against: the row was written on this machine, and a promotion here is what made it `completed`.
   */
  fromInstallation: string;
  /** The computer the clinic went to - this one, for a transfer this machine can act on. */
  toInstallation: string;
  state: TransferState;
  /** When the promotion took the clinic over. Null on a transfer that was never promoted, and on one completed before the column existed. */
  fenceClosedAt: Date | null;
  /** When an operator attested that they isolated the old host, and who. An attestation is not a fence timestamp. */
  isolationAttestedAt?: Date | null;
  isolationAttestedBy?: string | null;
  /** The age of the recovery point when the transfer started. Recorded with the transfer, never recomputed here. */
  backupAgeSeconds: number | null;
}

/**
 * What the disk and the data said about this machine, in the five states that exist. `not-offered`, `missing` and `unreadable` are not answers
 * about whose data this is, and none of them may be reported as "another computer".
 */
export type IdentityKeyState = 'not-offered' | 'missing' | 'unreadable' | 'mismatch' | 'match';

/**
 * Which of the five states the key file is in, from what the disk says rather than from a boolean.
 *
 * `present` and `absent` were the only two answers while `existsSync` was the question, and that is what hid #1138's Windows failure: the installer
 * mints the key at `%ProgramData%\Kelancare\keys\identity.key` with a grant naming the accounts that may read it, the recovery service runs as an
 * account that grant does not name, `existsSync` answered false on a directory it could not traverse, and the refusal told the operator their machine
 * had no key. The probe answers a third thing - there and unreadable - and that answer is a grant, so it gets its own state and its own sentence.
 *
 * `readPublicKey` is injected because this decides rather than reads: the caller supplies the real `readFileSync`, and a case supplies a reader that
 * throws, which is how the states are tested without a filesystem or a key.
 */
export const keyStateFor = (input: {
  /** Whether the restored data carries an identity at all. No row means there is nothing for a key to match. */
  hasIdentity: boolean;
  /** The key file the caller named or the resolver found, if either did. */
  keyFile: string | undefined;
  probe: (path: string) => 'present' | 'absent' | 'unreadable';
  readPublicKey: (path: string) => string;
  identityPublicKey: string;
}): { state: IdentityKeyState; keyError?: string; keyProblem?: 'permission' | 'content' } => {
  if (!input.hasIdentity) return { state: 'not-offered' };
  if (input.keyFile === undefined) return { state: 'not-offered' };
  const probe = input.probe(input.keyFile);
  if (probe === 'absent') return { state: 'missing' };
  if (probe === 'unreadable') {
    return {
      state: 'unreadable',
      keyError: 'permission denied',
      keyProblem: 'permission',
    };
  }
  try {
    const publicKey = input.readPublicKey(input.keyFile);
    return { state: publicKey.trim() === input.identityPublicKey.trim() ? 'match' : 'mismatch' };
  } catch (err) {
    // A read that was refused is the permission problem, not a content problem, and which one it is has to come from the error rather than from which
    // call raised it: `stat` can succeed on a path whose file the account may not open - the Windows proof of 2026-12-30 hit exactly that, because the
    // keys directory granted the recovery account read and the key file's own ACL, written by the mint with inheritance removed, did not name it. Sent
    // down the content branch, that failure told the operator to check they had the right file when the fix was a grant on the file.
    const code = (err as NodeJS.ErrnoException).code;
    const keyProblem = code === 'EACCES' || code === 'EPERM' ? 'permission' : 'content';
    return { state: 'unreadable', keyError: (err as Error).message, keyProblem };
  }
};

export interface ActivationEvidenceInput {
  /** The identifier the restored data carries, or null when it carries none. */
  identity: string | null;
  keyState: IdentityKeyState;
  /** The key file the caller named, for the sentence when it could not be read. */
  keyFile?: string;
  /** Why the key file could not be read, when `keyState` is `unreadable`. */
  keyError?: string;
  /**
   * The account this process is running as, for the sentence when the key is there and unreadable. On a clinic's machine that is a service
   * account - `NT SERVICE\clinic-recovery` during a restore - and the operator's next step is a grant naming it, so the sentence has to carry it.
   */
  runningAs?: string;
  /**
   * The paths this command looks in when nobody stated one, for the sentence when no key was found. "This machine was not given the key" with no
   * path is what made the Windows proof hard to read: the operator could not tell a missing key from a directory the command could not enter, and the
   * answer to either starts with knowing where it looked.
   */
  keyCandidates?: string[];
  /**
   * Which kind of unreadable. `permission` is a file that is there and this account may not read: the fix is a grant, and the sentence says so.
   * `content` is a file that was read and is not a usable key: the fix is a different file. One state, two different next steps - and a sentence that
   * guesses between them sends an operator to the wrong one.
   */
  keyProblem?: 'permission' | 'content';
  /** The transfer the caller cited, when it cited one. */
  transfer: ActivationTransfer | null;
  transferId: string | null;
}

export type ActivationMode = 'same-host' | 'move';

/**
 * The decision, as a union the compiler can narrow on: a move carries the transfer it is authorised by, and a same-host restore carries the one
 * it ignored, if any. The id comes from the decision rather than from the caller's argument, so nothing downstream can decide the path a second
 * time by looking at what was passed in.
 */
export type ActivationDecision =
  | { kind: 'refused'; sentence: string }
  | { kind: 'decided'; mode: 'same-host'; transferId: null; ignoredTransferId: string | null }
  | { kind: 'decided'; mode: 'move'; transferId: string; ignoredTransferId: null };

/**
 * The one place the path is decided. The refusal is a sentence a person at the clinic reads: it names what was found and what restores the
 * situation rather than only that something is wrong.
 */
export const activationEvidence = (input: ActivationEvidenceInput): ActivationDecision => {
  const { identity, keyState, transfer, transferId } = input;

  if (identity === null || identity.trim() === '') {
    return {
      kind: 'refused',
      sentence:
        'the restored data carries no installation identity, so nothing here says which computer the clinic came from and neither path - ' +
        'a restore onto this machine, or a move to it - can be established: restore a backup that carries the identity, or mint one and ' +
        'record a transfer',
    };
  }

  if (keyState === 'not-offered') {
    // The paths are named because the operator's next step depends on which one they expect to be there: a key that was never minted, and a key in a
    // directory this account cannot enter, are different repairs, and only one of them is a grant.
    const looked = (input.keyCandidates ?? []).map((candidate) => candidate.trim()).filter((candidate) => candidate !== '');
    const where = looked.length > 0 ? looked.join(', ') : 'the paths this command checks';
    return {
      kind: 'refused',
      sentence:
        `the restored data belongs to installation ${identity}, and no installation key file was found where this command looks - ${where} - ` +
        'so it cannot tell a restore from a move. Pass the installation key file if this is the computer the clinic came from; otherwise ' +
        'cite the transfer that moved the clinic here',
    };
  }

  if (keyState === 'missing') {
    // A path that does not exist is not evidence about whose data this is. Saying "another computer" here sends an operator to record a
    // transfer for a move that never happened, and the transfer they record is worse than the typo they made.
    return {
      kind: 'refused',
      sentence:
        `the installation key file ${input.keyFile ?? '(unnamed)'} does not exist, so this machine cannot show whether the restored data is ` +
        `its own: check the path, or pass the key file this installation was minted with. Nothing here says the data belongs to another ` +
        'computer, and no transfer is needed until it does',
    };
  }

  if (keyState === 'unreadable') {
    if (input.keyProblem === 'permission') {
      return {
        kind: 'refused',
        sentence:
          `the installation key file ${input.keyFile ?? '(unnamed)'} is there and this process could not read it ` +
          `(${input.keyError ?? 'the reason was not recorded'}). It is running as ${input.runningAs ?? 'an account this command could not name'}, ` +
          'so what is missing is a permission rather than the key: give that account read access to the file, or pass --identity-key with a copy ' +
          'it can read. Nothing here says the data belongs to another computer, and no transfer is needed until it does',
      };
    }
    return {
      kind: 'refused',
      sentence:
        `the installation key file ${input.keyFile ?? '(unnamed)'} could not be read as a key ` +
        `(${input.keyError ?? 'the reason was not recorded'}), so this machine cannot show whether the restored data is its own: check that ` +
        'the file is this installation\'s private key and that this account can read it. Nothing here says the data belongs to another ' +
        'computer, and no transfer is needed until it does',
    };
  }

  if (keyState === 'match') {
    // The machine holds the key for the identity in its own data: the clinic was restored onto the computer it came from. Nothing moved, so
    // there is no transfer to cite and no downtime to record - and a transfer the caller cited anyway is not used, because using it would
    // record a move that did not happen on a row that authorised a different one.
    return { kind: 'decided', mode: 'same-host', transferId: null, ignoredTransferId: transferId };
  }

  if (transfer === null) {
    return {
      kind: 'refused',
      sentence:
        `the restored data belongs to installation ${identity}, which is another computer, so this is a move and it needs a transfer record ` +
        'naming this installation: a restore from another machine cannot be activated as though it were a restore of this one',
    };
  }

  // The move before the state. The restored data is the computer the clinic came from, so the transfer has to be the move of *that* computer's
  // clinic. If it is not, the record's state is not the operator's problem yet, and a refusal that led with "not approved" would send them to
  // approve a transfer for a different move.
  if (transfer.fromInstallation !== identity) {
    return {
      kind: 'refused',
      sentence:
        `transfer ${transfer.id} moves the clinic from ${transfer.fromInstallation}, and the data restored on this computer belongs to ` +
        `${identity}, so this transfer does not describe this move`,
    };
  }

  // A transfer that moves the clinic to the computer the data is already from is not a move: it is the same-host restore, with the key that
  // would have proved it missing or wrong. This is the only part of the destination the restored data can check, and it is worth checking
  // because the alternative reading - "a completed transfer, so activate" - would put a second name on the clinic's own machine.
  if (transfer.toInstallation === identity) {
    return {
      kind: 'refused',
      sentence:
        `transfer ${transfer.id} moves the clinic to ${transfer.toInstallation}, and the data restored on this computer already belongs to ` +
        `${transfer.toInstallation}, so this record describes a move back to the computer the clinic is on: if this is that computer, ` +
        'restore again and pass its identity key file instead of a transfer',
    };
  }

  if (transfer.state === 'requested') {
    return {
      kind: 'refused',
      sentence:
        `transfer ${transfer.id} is still requested: it has been recorded but nobody has approved it, so the clinic has not been moved. ` +
        'Approve the transfer, promote this computer, and activate again',
    };
  }

  if (transfer.state === 'approved') {
    return {
      kind: 'refused',
      sentence:
        `transfer ${transfer.id} is approved but this computer has not been promoted under it, so it is not yet the clinic's authority. ` +
        'Run the promotion, then activate',
    };
  }

  if (transfer.state === 'abandoned') {
    return {
      kind: 'refused',
      sentence:
        `transfer ${transfer.id} was abandoned, so it moves nothing: the clinic is still on the computer it was on. ` +
        'Record a new transfer for this computer if the clinic is to move to it',
    };
  }

  // Blank is not evidence: an attestation whose person or sentence is empty names nobody and says nothing.
  const attested = (transfer.isolationAttestedAt ?? null) !== null && (transfer.isolationAttestedBy ?? '').trim() !== '';
  if (transfer.fenceClosedAt === null && !attested) {
    // Completion is not isolation. A row that says `completed` records that the clinic changed hands in the database; it says nothing about
    // whether the old machine stopped writing. So the refusal is about the missing evidence, not about the record being wrong - and it names
    // the two ways to supply it, because "the record is bad" would leave an operator with nothing to do.
    return {
      kind: 'refused',
      sentence:
        `transfer ${transfer.id} records no moment at which the old computer was isolated, so nothing here says the old host stopped writing. ` +
        'If an operator has isolated it, record that attestation and activate again; the downtime figure will stay unknown, because nobody ' +
        'observed the moment it stopped. If nobody has isolated it, isolate it first - this record cannot be activated on the strength of its ' +
        'completion alone',
    };
  }

  return { kind: 'decided', mode: 'move', transferId: transfer.id, ignoredTransferId: null };
};

/**
 * The outage, as one number: from the fence closing to the activation. Both instants are written by the database, and the arithmetic is kept here
 * so a case can hold it to its meaning - a negative duration is a clock that moved, and it is reported as zero rather than as a negative outage.
 */
export const downtimeSeconds = (fenceClosedAt: Date, activatedAt: Date): number =>
  Math.max(0, Math.floor((activatedAt.getTime() - fenceClosedAt.getTime()) / 1000));
