import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';

import {
  assess,
  bindsTo,
  type LicenceAssessment,
  type LicencePayload,
  type LocalIdentity,
} from './licence.rules';
import { readAndProve } from './licence.verify';

/**
 * The licence on the disk: where the file lives, when this installation last looked at the clock, and the one call the server makes.
 *
 * Both files sit beside the installation record the setup already writes (`Configuration\installation.json`), because a licence belongs to the
 * installation and travels with its data: a restore onto new hardware brings the licence with it, and the binding then decides whether it still
 * applies - which is the right question to ask, and the one the identity row already answers.
 *
 * `licence-state.json` is the machine's memory of time, and it exists for one reason: a paid period measured against a clock somebody can wind back
 * is not a period. It records the latest moment this installation has seen, and the assessment is taken at the later of that and the current clock,
 * so moving the date backwards can only make the machine look wrong, never lengthen what was paid for. It holds no secret and no copy of the
 * licence - a machine that loses it is a machine that was reset, which the licence itself still governs.
 */

export const LICENCE_FILE_NAME = 'licence.json';
export const LICENCE_STATE_FILE_NAME = 'licence-state.json';

/** The two paths, derived once so the reader, the writer and the tests cannot disagree about where a licence is. */
export const licencePaths = (dataRoot: string): { licence: string; state: string } => {
  const configuration = path.join(dataRoot, 'Configuration');
  return {
    licence: path.join(configuration, LICENCE_FILE_NAME),
    state: path.join(configuration, LICENCE_STATE_FILE_NAME),
  };
};

export type LicenceFileRead =
  | { present: true; text: string }
  | { present: false; text: null }
  /**
   * There is a file and this process may not read it - `EACCES` on a clinic's machine, which is a grant that does not name the account the service runs
   * as. It is carried as its own state with its own sentence: reporting it as "not JSON" told the Owner to download the file again, when the file was
   * fine and the fix was a permission.
   */
  | { present: true; text: null; unreadable: string };

/**
 * The file as it is, without an opinion about whether it is any good.
 *
 * A file that cannot be read is not an absent licence: `EACCES` here is a clinic whose data root belongs to another account, which is a different
 * fault with a different fix, and answering "no licence" would send them to buy one they already have. It is reported as present and unreadable, with
 * the error code carried, and the assessment calls it `tampered` with that reason - so the Owner is told the file could not be read rather than that it
 * was not JSON, which is the sentence that sent them to download a file that was already correct.
 */
export const readLicenceFile = (
  dataRoot: string,
  /** Injected so the permission branch can be read on a machine where the test user is refused nothing, as the identity code does for `probe`. */
  read: (file: string) => string = (file) => readFileSync(file, 'utf8'),
): LicenceFileRead => {
  try {
    return { present: true, text: read(licencePaths(dataRoot).licence) };
  } catch (err) {
    const error = err as NodeJS.ErrnoException;
    // Not there, or a path component that is not a directory: both mean this machine has no licence file.
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return { present: false, text: null };
    // Everything else is a file that exists and could not be read, and the reason travels: a permission is fixed by a grant, a corrupt read by a
    // different one, and a sentence that named neither sent the Owner to download a file that was already correct.
    return { present: true, text: null, unreadable: error.code ?? error.message };
  }
};

/** What the machine remembers between starts: the latest moment it saw, and which warnings it has already given. */
interface LicenceStateFile {
  last_seen_at?: unknown;
  warnings?: unknown;
}

const readState = (dataRoot: string): LicenceStateFile => {
  try {
    return JSON.parse(readFileSync(licencePaths(dataRoot).state, 'utf8')) as LicenceStateFile;
  } catch {
    return {};
  }
};

/** The latest moment this installation has recorded seeing, or null when it has recorded none. */
export const readLastSeen = (dataRoot: string): Date | null => {
  const parsed = readState(dataRoot);
  if (typeof parsed.last_seen_at !== 'string') return null;
  const at = Date.parse(parsed.last_seen_at);
  return Number.isNaN(at) ? null : new Date(at);
};

/**
 * Which warnings the Owner has already been given.
 *
 * Kept on the disk rather than in memory for the reason the warnings exist: a server that restarts every night would otherwise repeat the same
 * sentence every morning for a month, and a warning nobody reads is not a warning. A window is recorded once it has been shown, and the next window
 * is a different word, so "final" is never swallowed by "advance".
 */
export const readWarningsGiven = (dataRoot: string): string[] => {
  const parsed = readState(dataRoot);
  return Array.isArray(parsed.warnings) ? parsed.warnings.filter((value): value is string => typeof value === 'string') : [];
};

/**
 * Forgets which warnings have been given, keeping the clock record.
 *
 * Called when a renewal is imported. The record is keyed by the window's own name, and it lives on the disk, so a clinic that renewed would otherwise
 * carry the old period's two notices for the rest of the installation's life and meet the end of every later period in silence.
 */
export const clearWarningsGiven = (dataRoot: string): void => {
  const state = readState(dataRoot);
  if (!Array.isArray(state.warnings) || state.warnings.length === 0) return;
  const { state: statePath } = licencePaths(dataRoot);
  mkdirSync(path.dirname(statePath), { recursive: true });
  const temporary = `${statePath}.tmp`;
  writeFileSync(temporary, JSON.stringify({ ...state, warnings: [] }), 'utf8');
  renameSync(temporary, statePath);
};

/** Records a warning as given, alongside the last-seen moment rather than in place of it. */
export const recordWarningGiven = (dataRoot: string, warning: string): void => {
  const state = readState(dataRoot);
  const warnings = readWarningsGiven(dataRoot);
  if (warnings.includes(warning)) return;
  const { state: statePath } = licencePaths(dataRoot);
  mkdirSync(path.dirname(statePath), { recursive: true });
  const temporary = `${statePath}.tmp`;
  writeFileSync(temporary, JSON.stringify({ ...state, warnings: [...warnings, warning] }), 'utf8');
  renameSync(temporary, statePath);
};

/**
 * Records a moment, keeping the latest one.
 *
 * Written through a temporary file and a rename so a machine that loses power mid-write has the previous record rather than half of a new one - the
 * failure that matters here is not a lost second, it is a file that cannot be parsed on the next start, which would silently reset the floor the
 * clock is measured against.
 */
export const recordSeen = (dataRoot: string, at: Date): void => {
  const previous = readLastSeen(dataRoot);
  const latest = previous !== null && previous.getTime() > at.getTime() ? previous : at;
  const { state } = licencePaths(dataRoot);
  mkdirSync(path.dirname(state), { recursive: true });
  const temporary = `${state}.tmp`;
  // The warnings already given travel with the record: the two are one file, so a restart cannot lose the record of a notice and repeat it.
  writeFileSync(temporary, JSON.stringify({ ...readState(dataRoot), last_seen_at: latest.toISOString() }), 'utf8');
  renameSync(temporary, state);
};

export interface EvaluateInput {
  dataRoot: string;
  /** This installation's identity, or null when it has none: an install that never minted can hold a licence but cannot prove one is its own. */
  identity: LocalIdentity | null;
  /** The vendor's public key, compiled into the build. */
  vendorPublicKey: string;
  now: Date;
  /** Injected for the same reason `readLicenceFile`'s is: the unreadable-file sentence has to be provable where permissions refuse nothing. */
  read?: (file: string) => string;
}

/**
 * The whole answer, from the files on this machine: the state, the gates, the warning and the sentence.
 *
 * One function rather than four, because every caller - start-up, the schedule, the Owner's screen, the update gate - has to agree, and the way they
 * stop agreeing is by each assembling the facts slightly differently.
 */
export const evaluate = (input: EvaluateInput): LicenceAssessment => {
  const file = readLicenceFile(input.dataRoot, input.read);
  const proven =
    file.present && file.text !== null
      ? readAndProve(file.text, input.vendorPublicKey)
      : {
          verified: false as const,
          payload: null,
          refusal:
            file.present && file.text === null
              ? `the licence file is on this machine and could not be read (${file.unreadable}). That is a permission on the data folder, not a damaged file: the account the clinic's server runs as has to be allowed to read it.`
              : 'no licence file',
        };
  return assess({
    present: file.present,
    payload: proven.verified ? proven.payload : null,
    verified: proven.verified,
    refusal: proven.verified ? undefined : proven.refusal,
    now: input.now,
    lastSeen: readLastSeen(input.dataRoot),
    identity: input.identity,
  });
};

export type ImportResult =
  | { ok: true; payload: LicencePayload; previous: LicencePayload | null; shortened: boolean }
  | { ok: false; refusal: string };

/**
 * Importing a renewed licence: the one screen, the one write.
 *
 * It refuses for the two reasons that would otherwise turn into a support call - a file that does not prove, and a file issued to another
 * installation - and it accepts a shorter period rather than arguing with the vendor: a refund and a corrected sale both produce a licence that ends
 * sooner, and this end of the exchange is not the one that decides which of the two files is true.
 *
 * The write is the last thing that happens. A licence file that fails between the check and the disk is a licence the clinic can import again; a
 * file written before it was checked is one the next start-up would believe.
 */
export const importLicence = (input: EvaluateInput & { text: string }): ImportResult => {
  const proven = readAndProve(input.text, input.vendorPublicKey);
  if (!proven.verified) return { ok: false, refusal: proven.refusal };
  if (input.identity === null) {
    return { ok: false, refusal: 'this installation has no identity, so no licence can be proven to belong to it. The setup mints one; a restore that lost the key is the usual cause.' };
  }
  // The binding, before the file is written. Without this a validly signed licence sold to another clinic imported with `ok: true`, was written, and only
  // failed at the next assessment - so the Owner was told the import had worked and the gates then closed, which is the worst order for the two facts to
  // arrive in. Refusing here means the answer the Owner sees is the answer that is true.
  if (!bindsTo(proven.payload, input.identity)) {
    return {
      ok: false,
      refusal: 'this licence was issued to a different installation, so it cannot be used on this one. Send us the identifier and key fingerprint shown on this screen and we will issue one for this machine.',
    };
  }
  const before = evaluate(input);
  const previous = before.state === 'valid' || before.state === 'warning' ? readPreviousPayload(input) : null;
  const { licence } = licencePaths(input.dataRoot);
  mkdirSync(path.dirname(licence), { recursive: true });
  const temporary = `${licence}.tmp`;
  writeFileSync(temporary, input.text, 'utf8');
  renameSync(temporary, licence);
  // A renewal is a licence with a new id, and the id is the only thing in the payload that says so: the assessment deliberately carries none. The record
  // of warnings given is keyed by the window's name and lives on the disk, so without this the renewal inherited the old period's notices and the clinic
  // was never warned again. The same id is the same period, and the Owner is not told a second time.
  if (previous === null || previous.licence_id !== proven.payload.licence_id) clearWarningsGiven(input.dataRoot);
  const shortened = previous !== null && Date.parse(proven.payload.paid_through) < Date.parse(previous.paid_through);
  return { ok: true, payload: proven.payload, previous, shortened };
};

/**
 * The payload already on the machine, when it proves **and binds** - used only to say whether an import shortened the period.
 *
 * The binding is checked here too, and for the same reason it is checked above: a licence that names another installation is not this machine's
 * licence, so its end date is not a period this clinic ever had, and comparing against it would report a renewal as a shortening.
 */
export const readPreviousPayload = (input: EvaluateInput): LicencePayload | null => {
  // The same reader `evaluate` was given, so a caller that injected one sees one answer about what is on the disk: reading the real filesystem here
  // made `shortened` a fact about a file the assessment never looked at.
  const file = readLicenceFile(input.dataRoot, input.read);
  if (!file.present || file.text === null || input.identity === null) return null;
  const proven = readAndProve(file.text, input.vendorPublicKey);
  return proven.verified && bindsTo(proven.payload, input.identity) ? proven.payload : null;
};
