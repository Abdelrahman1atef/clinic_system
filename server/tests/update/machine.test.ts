/**
 * 079 (WP-06 slice 1, task 3): the machine half of the verdict, and the reason it can never answer `4`.
 *
 * A package that is trustworthy and a machine that is not ready are two different facts, and the sentences here are the ones a
 * support person acts on. Every case asserts the sentence, because "exit 3" alone does not tell anyone what to do.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { compareWithMachine, freeBytesAt, readInstalledVersion } from '../../src/cli/update/machine';
import type { UpdateManifest } from '../../src/cli/update/manifest';

const manifest = (over: Partial<UpdateManifest> = {}): UpdateManifest => ({
  product: 'kelancare',
  version: '0.2.0',
  schema: { from: [['20261221150000_challenges'], ['20261221150000_challenges', '20261222040000_limit_notice_claims']], to: '20261230090000_inventory' },
  trust_epoch: 1,
  installer: { file: 'KelanCare-Setup-0.2.0.exe', sha256: 'a'.repeat(64) },
  released_at: '2026-12-30T09:00:00Z',
  ...over,
});

const facts = (over: Partial<{ installedVersion: string; appliedMigrations: string[]; freeBytes: number }> = {}) => ({
  installedVersion: '0.1.0',
  appliedMigrations: ['20261221150000_challenges'],
  freeBytes: 40 * 1024 ** 3,
  ...over,
});

it('accepts a newer package for this product whose start set is exactly what the database has', () => {
  expect(compareWithMachine(manifest(), facts())).toEqual({ ok: true });
  // Either declared set, and the order the migrations were applied in does not matter: it is a set.
  expect(compareWithMachine(manifest(), facts({ appliedMigrations: ['20261222040000_limit_notice_claims', '20261221150000_challenges'] }))).toEqual({ ok: true });
});

it('refuses a package for another product, or for this version, as this machine not being ready', () => {
  expect(compareWithMachine(manifest({ product: 'otherclinic' }), facts())).toEqual({
    ok: false, exitCode: 3, message: 'the update package is for otherclinic 0.2.0, and this installation is kelancare 0.1.0',
  });
  expect(compareWithMachine(manifest({ version: '0.1.0' }), facts())).toEqual({
    ok: false, exitCode: 3, message: 'the update package is for kelancare 0.1.0, and this installation is kelancare 0.1.0',
  });
  expect(compareWithMachine(manifest({ version: '0.0.9' }), facts())).toEqual({
    ok: false, exitCode: 3, message: 'the update package is for kelancare 0.0.9, and this installation is kelancare 0.1.0',
  });
});

it('refuses a database that matches none of the declared start sets', () => {
  // A migration this product has never heard of: mixed or unknown, and the sentence says so rather than naming a version.
  expect(compareWithMachine(manifest(), facts({ appliedMigrations: ['20261221150000_challenges', '20261299999999_someone_elses'] }))).toEqual({
    ok: false, exitCode: 3, message: "this installation's database does not match any version this product can update from",
  });
});

it('refuses a database that is behind the oldest version the package can start from, and names where it is', () => {
  // An empty history is a strict subset of every declared set, so it is "behind" rather than "unknown".
  expect(compareWithMachine(manifest(), facts({ appliedMigrations: [] }))).toEqual({
    ok: false, exitCode: 3, message: "this installation's database is at no migrations, which this update cannot start from",
  });
});

it('reads the installed version from the setup record, and falls back to the shell rather than the server', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kelancare-machine-'));
  try {
    fs.mkdirSync(path.join(root, 'resources', 'app'), { recursive: true });
    // The server's own package.json is the trap this fallback exists to avoid: it says 1.0.0 for every installation.
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '1.0.0' }));
    fs.writeFileSync(path.join(root, 'resources', 'app', 'package.json'), JSON.stringify({ version: '0.1.0' }));
    expect(readInstalledVersion(root)).toBe('0.1.0');

    fs.mkdirSync(path.join(root, 'Configuration'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Configuration', 'installation.json'), JSON.stringify({ version: '0.1.2', installed_at: '2026-12-28T10:00:00Z' }));
    expect(readInstalledVersion(root)).toBe('0.1.2');

    // Nothing recorded anywhere: null, so the caller refuses instead of comparing against a guess.
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'kelancare-machine-empty-'));
    try {
      expect(readInstalledVersion(empty)).toBeNull();
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it('reports free space for the directory it is given, and zero rather than throwing for one that is not there', () => {
  expect(freeBytesAt(os.tmpdir())).toBeGreaterThan(0);
  expect(freeBytesAt(path.join(os.tmpdir(), 'kelancare-does-not-exist-000'))).toBe(0);
});
