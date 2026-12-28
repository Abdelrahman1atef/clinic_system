/**
 * 079 (WP-06 slice 1, task 3): what this machine is, and whether it can take the package.
 *
 * The package has just been proved to be the package it says it is. This is the other half of the verdict: the same bytes on a
 * machine that is ready are accepted, and on a machine that is not they are exit `3` - trustworthy, and not applicable here. A
 * caller that reads only "non-zero" would send a clinic to look at its disk when the package was forged, which is why the two
 * codes exist and why nothing in this file may answer `4`.
 *
 * The facts are read through a small interface rather than a database client, so the comparisons are unit-testable and the
 * Windows installation's own records are the only thing the CLI has to know about.
 */

import fs from 'fs';
import path from 'path';

import { PRODUCT, type UpdateManifest } from './manifest';

export interface MachineFacts {
  /** The version this installation is, as the setup recorded it. */
  installedVersion: string;
  /** The migrations the database says it has applied, in any order. */
  appliedMigrations: string[];
  /** Free bytes on the drive that holds `Updates\`. */
  freeBytes: number;
}

export type MachineVerdict = { ok: true } | { ok: false; exitCode: 3; message: string };

const refuse = (message: string): MachineVerdict => ({ ok: false, exitCode: 3, message });

const gib = (bytes: number): string => (bytes / 1024 ** 3).toFixed(1);

/**
 * The installed version.
 *
 * `Configuration\installation.json` is what the setup wrote when it installed, and it is the only record that is a statement
 * about *this installation*. The fallback is the shell's own `resources\app\package.json` - and specifically not the
 * installation's `package.json`, which is the server's build artefact (`1.0.0`) and would make every correct update look older
 * than the installation. That mistake was made once already, in this package's own plan.
 */
export const readInstalledVersion = (installRoot: string): string | null => {
  const recorded = path.join(installRoot, 'Configuration', 'installation.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(recorded, 'utf8')) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim() !== '') return parsed.version.trim();
  } catch {
    /* fall through to the shell's own package.json */
  }
  const shell = path.join(installRoot, 'resources', 'app', 'package.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(shell, 'utf8')) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim() !== '') return parsed.version.trim();
  } catch {
    /* nothing recorded: the caller refuses rather than guessing */
  }
  return null;
};

/** Free space on the drive that holds the package, which is the drive the update would be applied from. */
export const freeBytesAt = (directory: string): number => {
  try {
    const stats = fs.statfsSync(directory);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return 0;
  }
};

/** Semver enough for the versions this product ships: numbers, compared as numbers, with a prerelease sorting before release. */
const compareVersions = (left: string, right: string): number => {
  const parse = (value: string): { parts: number[]; pre: string } => {
    const [core, pre = ''] = value.replace(/^v/, '').split('-', 2);
    return { parts: core.split('.').map((part) => Number.parseInt(part, 10) || 0), pre };
  };
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < Math.max(a.parts.length, b.parts.length); index += 1) {
    const diff = (a.parts[index] ?? 0) - (b.parts[index] ?? 0);
    if (diff !== 0) return diff;
  }
  if (a.pre === b.pre) return 0;
  if (a.pre === '') return 1;
  if (b.pre === '') return -1;
  return a.pre < b.pre ? -1 : 1;
};

const asSet = (values: string[]): Set<string> => new Set(values);

const sameSet = (left: Set<string>, right: string[]): boolean => left.size === right.length && right.every((entry) => left.has(entry));

/**
 * The comparison. Every answer here is exit `3`: this package is fine, and this machine is not ready for it.
 *
 * The schema rule is the one worth reading twice. `schema.from` is a list of **sets** of migration names, and the installation's
 * applied history must equal one of them exactly - not be a prefix, not fall inside a range. A set that is a strict subset of a
 * declared set means the database is behind the oldest version this package can start from, which is a different sentence from a
 * database that matches nothing this product knows.
 */
export const compareWithMachine = (manifest: UpdateManifest, facts: MachineFacts): MachineVerdict => {
  if (manifest.product !== PRODUCT) {
    return refuse(`the update package is for ${manifest.product} ${manifest.version}, and this installation is ${PRODUCT} ${facts.installedVersion}`);
  }
  if (compareVersions(manifest.version, facts.installedVersion) <= 0) {
    return refuse(`the update package is for ${manifest.product} ${manifest.version}, and this installation is ${PRODUCT} ${facts.installedVersion}`);
  }

  const applied = asSet(facts.appliedMigrations);
  if (!manifest.schema.from.some((set) => sameSet(applied, set))) {
    const behind = manifest.schema.from.some((set) => set.length > applied.size && [...applied].every((entry) => set.includes(entry)));
    if (behind) {
      const latest = [...applied].sort().at(-1) ?? 'no migrations';
      return refuse(`this installation's database is at ${latest}, which this update cannot start from`);
    }
    return refuse("this installation's database does not match any version this product can update from");
  }

  return { ok: true };
};

/**
 * Space, reported but not refused on. When the manifest does carry a size requirement, note where the number has to be measured:
 * `freeBytesAt(packageDirectory)` is the drive holding `Updates\`, and an installation that puts its data on a separate volume
 * needs the space where the installer writes, not where the package was staged. `spec.md` §4.1's manifest carries no size requirement, and the refusal table's "this
 * machine has <n> GB free, and the update needs <m> GB" has no `<m>` to compare against yet. Inventing one here - a multiple of
 * the installer's size, say - would be this file deciding a number the package never stated, so the fact is exposed and the
 * refusal waits for the manifest field that gives it meaning.
 */
export const freeSpaceLine = (facts: MachineFacts): string => `${gib(facts.freeBytes)} GB free`;
