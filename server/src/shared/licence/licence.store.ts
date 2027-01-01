import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';

import {
  assess,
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

export type LicenceFileRead = { present: true; text: string } | { present: false; text: null };

/**
 * The file as it is, without an opinion about whether it is any good.
 *
 * A directory that cannot be read is not an absent licence: `EACCES` here is a clinic whose data root belongs to another account, which is a
 * different fault with a different fix, and answering "no licence" would send them to buy one they already have. It is reported as present with
 * unreadable text, and the assessment calls it `tampered` - the state that closes the three gates and tells the Owner the file could not be read.
 */
export const readLicenceFile = (dataRoot: string): LicenceFileRead => {
  try {
    return { present: true, text: readFileSync(licencePaths(dataRoot).licence, 'utf8') };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { present: false, text: null };
    return { present: true, text: '' };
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
}

/**
 * The whole answer, from the files on this machine: the state, the gates, the warning and the sentence.
 *
 * One function rather than four, because every caller - start-up, the schedule, the Owner's screen, the update gate - has to agree, and the way they
 * stop agreeing is by each assembling the facts slightly differently.
 */
export const evaluate = (input: EvaluateInput): LicenceAssessment => {
  const file = readLicenceFile(input.dataRoot);
  const proven = file.present ? readAndProve(file.text, input.vendorPublicKey) : { verified: false as const, payload: null, refusal: 'no licence file' };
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
  const before = evaluate(input);
  const previous = before.state === 'valid' || before.state === 'warning' ? readPreviousPayload(input) : null;
  const { licence } = licencePaths(input.dataRoot);
  mkdirSync(path.dirname(licence), { recursive: true });
  const temporary = `${licence}.tmp`;
  writeFileSync(temporary, input.text, 'utf8');
  renameSync(temporary, licence);
  const shortened = previous !== null && Date.parse(proven.payload.paid_through) < Date.parse(previous.paid_through);
  return { ok: true, payload: proven.payload, previous, shortened };
};

/** The payload already on the machine, when it proves and binds - used only to say whether an import shortened the period. */
const readPreviousPayload = (input: EvaluateInput): LicencePayload | null => {
  const file = readLicenceFile(input.dataRoot);
  if (!file.present) return null;
  const proven = readAndProve(file.text, input.vendorPublicKey);
  return proven.verified ? proven.payload : null;
};
