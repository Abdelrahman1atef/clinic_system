/**
 * The installation's recovery settings, in one document the service owns.
 *
 * Why this exists, and why it is not `.env`: the clinic's backup destination has to be changeable from inside the product, and the file every service
 * starts from cannot be that surface. `Configuration\.env` is granted to the services read-only on purpose (a service that can rewrite the file it was
 * started with can change its own database password), and it already has three writers, each with its own care about quoting and line endings. A fourth
 * writer reachable from a web request is a fourth way to corrupt the file the whole installation starts from.
 *
 * Why it is a file and not a row: a backup belongs to the installation, not to a tenant, so there is no organisation to hang it on. And the service
 * must know where to write when the database is the broken thing, which is the same reason its state is a file.
 *
 * Why it is not a second `.env`: it carries exactly one fact, and it is the only authority for that fact. The precedence rule is stated once, in
 * `effectiveTarget`: once this document exists, `.env` is never consulted for the destination, not as a fallback and not as a default. It is seeded
 * from `.env` exactly once, so there is never a moment with two live answers, and a document that cannot be read is reported as not configured rather
 * than silently replaced by the value in `.env` - a silent fallback is precisely how two destinations happen.
 */

import fs from 'fs';
import path from 'path';

import { hasSameDeviceConsent, toBashPath, type RecoveryConfig } from './config';

export const SETTINGS_VERSION = 1;

/** Where the document lives, relative to the installation's data root. One name, used by the service, the installer and the tests. */
export const SETTINGS_FILE_NAME = 'config.json';

export interface RecoverySettings {
  version: number;
  /**
   * The clinic's backup destination, in the form the operator wrote it (`D:\clinic-backup`). Null on an installation that has none, which is a demo
   * installation and a legitimate state rather than a broken one.
   */
  target: string | null;
  /** How this value got here, so `status` can name it instead of implying that somebody chose it. */
  seeded_from: 'BACKUP_TARGET_DIR' | 'request' | null;
  updated_at: string;
  /** Who asked for the value: the operator's name from the request, or null when it was seeded at install. */
  updated_by: string | null;
  /**
   * True when this destination is on the same disk as the clinic's data, and the person who installed it said so out loud.
   *
   * The installer's page refuses to write a destination on the data's own disk unless that acknowledgement is ticked, and it records the answer as
   * `BACKUP_TARGET_SAME_DEVICE=1` in `.env`. It is carried here so the screen can say what such a copy does and does not survive, beside the last
   * successful backup, instead of leaving a clinic to believe it is protected against the disk failing. A copy on another disk is false and needs no
   * sentence.
   */
  same_device: boolean;
}

export interface SettingsRead {
  settings: RecoverySettings | null;
  readable: boolean;
  /** True when there is no file at all: a first run, which is seeded rather than refused. */
  missing: boolean;
  error: string | null;
}

export const settingsPath = (recoveryDir: string): string => path.join(recoveryDir, SETTINGS_FILE_NAME);

/**
 * A document is only usable when it says what version it is and carries a target that is either null or a non-empty string. Anything else is
 * `unreadable`, which the caller reports as not configured: guessing at half a settings document is how a machine backs up to the wrong place.
 */
export const parseSettings = (raw: unknown): RecoverySettings | null => {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<RecoverySettings>;
  if (value.version !== SETTINGS_VERSION) return null;
  if (!(value.target === null || (typeof value.target === 'string' && value.target.trim() !== ''))) return null;
  if (typeof value.updated_at !== 'string' || Number.isNaN(new Date(value.updated_at).getTime())) return null;
  const seeded = value.seeded_from === 'BACKUP_TARGET_DIR' || value.seeded_from === 'request' ? value.seeded_from : null;
  return {
    version: SETTINGS_VERSION,
    target: value.target === null ? null : value.target.trim(),
    seeded_from: seeded,
    updated_at: value.updated_at,
    updated_by: typeof value.updated_by === 'string' && value.updated_by !== '' ? value.updated_by : null,
    // Absent in a document written before this field existed, and absent means "not acknowledged": a warning invented for an installation that never
    // gave the answer would be as wrong as a missing one for an installation that did.
    same_device: value.same_device === true,
  };
};

export const readSettings = (file: string): SettingsRead => {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { settings: null, readable: false, missing: true, error: `${file} does not exist yet` };
    return { settings: null, readable: false, missing: false, error: `${file} could not be read: ${(error as Error).message}` };
  }
  try {
    const parsed = parseSettings(JSON.parse(raw));
    if (!parsed) return { settings: null, readable: false, missing: false, error: `${file} is not a version ${SETTINGS_VERSION} recovery settings document` };
    return { settings: parsed, readable: true, missing: false, error: null };
  } catch (error) {
    return { settings: null, readable: false, missing: false, error: `${file} could not be parsed: ${(error as Error).message}` };
  }
};

/**
 * Temp-then-rename, for the same reason the state file is: a machine that loses power while this is being written must come back with the previous
 * document, not half a document that reads as "no destination configured" on a machine that has one.
 */
export const writeSettings = (file: string, settings: RecoverySettings): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, file);
};

/**
 * The one seeding path: a missing document is created from the value the installation already carries in `.env`, and `.env` is not written back.
 * Called on every resolution, so a machine that has never had the document gets one before its first run rather than after it.
 *
 * A machine with no destination gets no document. There is nothing to record - nobody chose anything - and the document is not a note: once it exists,
 * `.env` is never consulted for the destination again, so seeding it empty would freeze "no destination" as a decision and quietly ignore a destination
 * the installation carries. It also puts a settings file on a machine that has none, which is the thing the Windows lane's no-destination case refuses:
 * a clinic that never chose a backup destination should not have one on disk that nobody selected. The first destination, from the clinic's screen,
 * writes the document itself.
 */
export const seedSettings = (file: string, envTarget: string | null, now: Date, sameDevice = false): RecoverySettings => {
  const settings: RecoverySettings = {
    version: SETTINGS_VERSION,
    target: envTarget === null || envTarget.trim() === '' ? null : envTarget.trim(),
    seeded_from: 'BACKUP_TARGET_DIR',
    updated_at: now.toISOString(),
    updated_by: null,
    same_device: sameDevice,
  };
  if (settings.target !== null) writeSettings(file, settings);
  return settings;
};


export interface ResolvedSettings {
  /** The configuration the service should run with, with the destination from the document. */
  config: RecoveryConfig;
  /** What `status` reports: which value is in force and where it came from. */
  applied: { path: string | null; source: 'config.json' | 'env' | 'none'; updated_at: string | null; error: string | null; same_device: boolean };
  /** The document as read, for a caller that needs to rewrite it (a request that changes the destination). */
  settings: RecoverySettings | null;
}

/**
 * The precedence rule, in one place: the document is the authority for the destination once it exists.
 *
 * - missing: seed it from `.env` and use that value (first run, and the only moment `.env` decides anything);
 * - readable: use its target, and never look at `.env` again for this key;
 * - unreadable: report not configured with the reason. No fallback to `.env`, because a fallback here is a second destination that nobody chose.
 *
 * The rest of the configuration still comes from `.env`: this document owns one key, not the installation.
 */
export const resolveSettings = (input: { config: RecoveryConfig; settingsFile: string; now: Date }): ResolvedSettings => {
  const read = readSettings(input.settingsFile);
  if (read.missing) {
    const envTarget = input.config.targetWindowsPath;
    // The installer's own answer travels with the value it applies to: a destination on the data's disk is only ever there because somebody ticked
    // the acknowledgement, and the seed is the one moment `.env` decides anything.
    const seeded = seedSettings(input.settingsFile, envTarget, input.now, hasSameDeviceConsent(input.config, envTarget));
    // Nothing to seed and nothing written: the machine has no document and no destination, and `.env` stays the fallback until a person sets one. The
    // source says so rather than claiming a document that is not there.
    if (seeded.target === null) {
      return {
        config: withTarget(input.config, null),
        applied: { path: null, source: 'none', updated_at: null, error: null, same_device: false },
        settings: null,
      };
    }
    return {
      config: withTarget(input.config, seeded.target),
      applied: { path: seeded.target, source: 'config.json', updated_at: seeded.updated_at, error: null, same_device: seeded.same_device },
      settings: seeded,
    };
  }
  if (!read.readable || !read.settings) {
    return {
      config: withTarget(input.config, null),
      applied: { path: null, source: 'none', updated_at: null, error: read.error, same_device: false },
      settings: null,
    };
  }
  return {
    config: withTarget(input.config, read.settings.target),
    applied: {
      path: read.settings.target,
      source: 'config.json',
      updated_at: read.settings.updated_at,
      error: null,
      same_device: read.settings.same_device && hasSameDeviceConsent(input.config, read.settings.target),
    },
    settings: read.settings,
  };
};

/**
 * A copy of the configuration with the destination replaced. Both forms are set together and `toBashPath` refuses a relative path, so a destination
 * that reaches the shell is absolute or the caller has an exception to handle rather than a run that writes somewhere unexpected.
 */
export const withTarget = (config: RecoveryConfig, target: string | null): RecoveryConfig => {
  const windows = target === null || target.trim() === '' ? null : target.trim();
  return { ...config, targetWindowsPath: windows, targetBashPath: windows === null ? null : toBashPath(windows) };
};
