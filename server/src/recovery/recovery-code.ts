/**
 * 079 (#531): the code a clinic can reset its own administrator password with, on a machine with no internet and no vendor.
 *
 * A clinic installation has one Owner. If that password is lost there is nothing on the machine to ask: sign-in refuses everybody, the vendor is not
 * reachable, and the only documented way back is a restore from backup - which throws away every record since the last backup to recover a password.
 * This is the third way.
 *
 * What it is, and what it deliberately is not:
 *
 *   - **one code per installation**, printed in the install summary and written to `Configuration\recovery-code.txt` with an ACL only administrators
 *     hold. It is not a second factor and it is not a password: it is the machine's own authority to say "this person is standing at me";
 *   - **the same alphabet and the same hashing as `shared/recovery-codes.ts`** - twelve characters without 0/O/1/I, scrypt with a per-file salt, and
 *     the same normalisation, so a code read aloud over the phone survives the trip. Two code formats in one product is two things to get wrong;
 *   - **reusable, and every use is audited.** A one-time code sounds safer and is not: a reset that fails halfway would spend it, and the clinic would
 *     be back to the backup. What makes it safe is that it is only useful to somebody who can already read an administrator-only file on that machine.
 *
 * The file carries the plaintext *and* the hash of the plaintext. The plaintext is what the operator reads when the printed sheet is gone; the hash is
 * what makes a hand-edited file fail instead of granting a reset. A file whose two halves disagree has been changed, and this refuses it rather than
 * trusting either half.
 */
import crypto from 'crypto';

import { generate, indexOf, normaliseRecoveryCode, type StoredRecoveryCode } from '../shared/recovery-codes';

/** Twelve characters of the no-confusable alphabet: 32^12, and short enough to read off a sheet and type. */
export const RECOVERY_CODE_LENGTH = 12;

export interface RecoveryCodeFile {
  version: 1;
  /** What the operator reads: `XXXX-XXXX-XXXX`, grouped in fours. */
  code: string;
  /** scrypt(plaintext, salt), hex - the value the reset verifies. */
  hash: string;
  /** Hex salt, per file. */
  salt: string;
  created_at: string;
  installation_id: string | null;
  /**
   * The Owner's sign-in address, so the reset tool knows whose password it is resetting without asking a locked-out clinic to remember it. Not a
   * secret - it is the name on the sign-in screen - and the file is administrator-only anyway.
   */
  owner_email?: string;
}

export interface CreatedRecoveryCode {
  /** The value to print in the install summary, grouped for reading. */
  display: string;
  /** The file to write, already serialised. */
  json: string;
}

const storedOf = (entry: RecoveryCodeFile): StoredRecoveryCode[] => [{ hash: entry.hash, salt: entry.salt, used_at: null }];

/**
 * A new code for this installation. `generate` is the shared implementation - one code, of this length - so the alphabet and the hash never drift from
 * the ones the second-factor codes use.
 */
export const createRecoveryCode = (installationId: string | null, now: Date = new Date(), ownerEmail: string | null = null): CreatedRecoveryCode => {
  const made = generate(1, RECOVERY_CODE_LENGTH);
  const plain = made.plain[0];
  const stored = made.stored[0];
  const file: RecoveryCodeFile = {
    version: 1,
    code: plain,
    hash: stored.hash,
    salt: stored.salt,
    created_at: now.toISOString(),
    installation_id: installationId,
    ...(ownerEmail === null ? {} : { owner_email: ownerEmail }),
  };
  return { display: plain, json: JSON.stringify(file, null, 2) + '\n' };
};

/**
 * The file as written, or a refusal that says which way it is wrong. Three distinct answers, because they send a person to three different places: the
 * file is not there (the install did not write one), it is not this file (something else is at that path), or its two halves disagree (it was edited).
 */
export const parseRecoveryCodeFile = (text: string): RecoveryCodeFile => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('the recovery code file is not JSON: it is damaged, and a damaged file cannot authorise a reset');
  }
  const file = parsed as Partial<RecoveryCodeFile>;
  if (file === null || typeof file !== 'object') throw new Error('the recovery code file is not an object');
  if (file.version !== 1) throw new Error(`the recovery code file is version ${String(file.version)}, and this tool understands version 1`);
  if (typeof file.code !== 'string' || typeof file.hash !== 'string' || typeof file.salt !== 'string') {
    throw new Error('the recovery code file is missing its code, its hash or its salt');
  }
  // The two halves have to agree. A file where they do not has been changed by somebody, and neither half is evidence of anything.
  const expected = storedOf(file as RecoveryCodeFile)[0];
  const recomputed = indexOf([expected], file.code);
  if (recomputed !== 0) {
    throw new Error('the recovery code file has been changed: the code it holds does not match the hash it holds, so it cannot authorise a reset');
  }
  return file as RecoveryCodeFile;
};

/** Whether `input` is this installation's code. Normalised, so case, spaces and dashes do not decide it. */
export const verifyRecoveryCode = (file: RecoveryCodeFile, input: string): boolean => {
  const normalised = normaliseRecoveryCode(input);
  if (normalised.length !== RECOVERY_CODE_LENGTH) return false;
  return indexOf(storedOf(file), input) === 0;
};

/** The code's own fingerprint for an audit row: never the code, and never enough of it to shorten a search. */
export const recoveryCodeFingerprint = (file: RecoveryCodeFile): string =>
  crypto.createHash('sha256').update(`recovery-code:${file.hash}`).digest('hex').slice(0, 16);
