/**
 * 079 (WP-06 slice 1): the facts about *this* machine, and every way they can make a trustworthy package unusable here.
 *
 * These are the `3` refusals: nothing is wrong with the package, the installation is not in a state to take it. They are kept apart from the package's
 * own checks on purpose (see `refusal.ts`), because a clinic told "not ready" for a forged package is sent to look at their disk space.
 *
 * Two of the facts are read here - the installed version and the free space. The applied migration history is *passed in*: reading it means a database
 * connection and the installation's credentials, and this folder is not allowed to grow a second way of talking to PostgreSQL. The Windows entry point
 * (`deploy/windows/update/verify-update.ps1`) reads it with the bundled `psql` and the installation's own `.env`, and hands it over as a JSON list,
 * oldest first. That also keeps every comparison below a unit test rather than a machine-dependent hope.
 */
import fs from 'fs';
import path from 'path';

import { notReady, type Refusal } from './refusal';
import type { UpdateManifest } from './manifest';

export const PRODUCT_INSTALLED = 'kelancare';

/** The file the setup writes when it installs: what this machine is at, rather than what some build said. */
export const INSTALLATION_FILE = 'installation.json';

/**
 * How much room an update needs, in GB, before it may start.
 *
 * Slice 2 is where the real number is known: it takes the pre-migration backup, and the backup's size is a function of the database. Until then this is
 * the floor the acceptance table fixes (A10), stated as one constant so that slice 2 replaces a number rather than finding a scattered assumption.
 */
export const FREE_SPACE_FLOOR_GB = 6;

const GIB = 1024 ** 3;

export type InstalledVersionRead = { ok: true; version: string } | { ok: false; refusal: Refusal };
export type FreeSpaceRead = { ok: true; bytes: number } | { ok: false; refusal: Refusal };

export interface VersionSources {
  /** `<data>\Configuration`: where the installer records what it installed. */
  configurationDir: string;
  /**
   * `<install>\Host\app`: the program folder. Kept because the caller's shape carries it, and it is **not** a version source - the shell is packed into
   * `resources\app.asar`, so nothing under it is readable as a version.
   */
  installationDir: string;
}

/**
 * The version of this installation, from the record the setup writes when it installs.
 *
 * `Configuration\installation.json` is written by the setup at the end of a successful install: `{"version": "0.1.0", "installed_at": "..."}`. It is
 * the only source that is a statement about *this machine* rather than about a build, and it is the only source this function will read.
 *
 * **There is deliberately no fallback.** The one this function used to have pointed at the shell's `resources\app\package.json`, and electron-builder
 * does not create that directory: it packs the shell into `resources\app.asar`. So on every real installation the record was absent and the fallback was
 * absent too, and the gate refused every correct update as "this installation records no version" - while the install reported success. A fallback that
 * guesses between package.json files is how this went wrong twice (the server's says `1.0.0`, which refuses every update as older). One source, and a
 * sentence that names the remedy.
 */
export const readInstalledVersion = ({ configurationDir }: VersionSources): InstalledVersionRead => {
  const file = path.join(configurationDir, INSTALLATION_FILE);
  if (!fs.existsSync(file)) {
    return {
      ok: false,
      refusal: notReady(
        `this installation records no version: ${file} is not there. An installation made before the setup wrote that record gets one by running the setup once more.`,
      ),
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { ok: false, refusal: notReady(`this installation's ${file} is not readable JSON`) };
  }
  const version = (parsed as { version?: unknown }).version;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    return { ok: false, refusal: notReady(`this installation's ${file} carries no version this product can read`) };
  }
  return { ok: true, version };
};

/** Free space on the volume holding the update package. The caller may measure it instead; Windows' own answer wins when it has one. */
export const readFreeBytes = (dir: string): FreeSpaceRead => {
  try {
    const stats = fs.statfsSync(dir);
    return { ok: true, bytes: stats.bavail * stats.bsize };
  } catch {
    return { ok: false, refusal: notReady(`the free space on the drive holding ${dir} could not be read`) };
  }
};

const compareVersions = (a: string, b: string): number => {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
};

/**
 * A6: the package must be for this product and newer than what is installed. A package for another product is `manifest.ts`'s `evaluateProduct`; this
 * is the version half, and it is one sentence for both "the same version" and "an older one" because both mean the same thing to the person reading it:
 * there is nothing here to apply.
 */
export const evaluateVersion = (manifest: UpdateManifest, installedVersion: string): Refusal | null =>
  compareVersions(manifest.version, installedVersion) > 0
    ? null
    : notReady(`the update package is for ${manifest.product} ${manifest.version}, and this installation is ${PRODUCT_INSTALLED} ${installedVersion}`);

const sameSet = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((name) => right.includes(name));

/**
 * A7 and A8: the applied history must *equal* one of the sets the package declares it can start from. A set, not a range, because the applied history is
 * a set of names and comparing them as versions would be an invention; a list of sets, because a clinic may have installed at a version carrying more
 * migrations than the one before it.
 *
 * Two refusals, because they send a person to two different places:
 *
 * - A7: the database is at a migration this package does not name at all. Its sentence names that migration, which is the one thing the reader needs.
 * - A8: every migration is one the package names, but the set as a whole is not one it can start from - a strict prefix of a declared set, or a mixture
 *   of two of them. Nothing to point at, so the sentence says exactly that.
 */
export const evaluateSchema = (manifest: UpdateManifest, appliedMigrations: readonly string[]): Refusal | null => {
  if (appliedMigrations.length === 0) {
    return notReady(`this installation's database has no applied migrations, which this update cannot start from`);
  }
  if (manifest.schema.from.some((declared) => sameSet(declared, appliedMigrations))) {
    return null;
  }
  const declaredNames = new Set(manifest.schema.from.flat());
  const unknown = appliedMigrations.find((name) => !declaredNames.has(name));
  if (unknown) {
    return notReady(`this installation's database is at ${unknown}, which this update cannot start from`);
  }
  return notReady(`this installation's database does not match any version this product can update from`);
};

/** A10: a floor, not a prediction. See `FREE_SPACE_FLOOR_GB`. */
export const evaluateFreeSpace = (freeBytes: number): Refusal | null => {
  const needed = FREE_SPACE_FLOOR_GB * GIB;
  if (freeBytes >= needed) return null;
  const freeGb = Math.max(0, Math.floor(freeBytes / GIB));
  return notReady(`this machine has ${freeGb} GB free, and the update needs ${FREE_SPACE_FLOOR_GB} GB`);
};
