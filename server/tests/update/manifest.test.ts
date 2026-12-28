/**
 * 079 (WP-06 slice 1, task 1): every way an update package can fail to be the package it claims to be.
 *
 * Each case asserts the exit code *and* the sentence, because the exit code is what a script reads and the sentence is what the
 * person in front of the machine reads. A test that asserted only "not ok" would pass on a refusal that says the wrong thing.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { isUpdateManifest, readManifest, sha256OfFile } from '../../src/cli/update/manifest';

const installerBytes = Buffer.from('MZ synthetic installer for the manifest reader');

const manifest = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  product: 'kelancare',
  version: '0.2.0',
  schema: { from: [['20261221150000_challenges']], to: '20261230090000_inventory' },
  trust_epoch: 1,
  installer: { file: 'KelanCare-Setup-0.2.0.exe', sha256: sha256OfFileOf(installerBytes) },
  released_at: '2026-12-30T09:00:00Z',
  ...over,
});

let directory = '';

const packageDirectory = (body: Record<string, unknown>, options: { installer?: Buffer | null; manifest?: string | null } = {}): string => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kelancare-update-'));
  const manifestText = options.manifest === undefined ? JSON.stringify(body) : options.manifest;
  if (manifestText !== null) fs.writeFileSync(path.join(directory, 'manifest.json'), manifestText);
  const installer = options.installer === undefined ? installerBytes : options.installer;
  if (installer !== null) fs.writeFileSync(path.join(directory, 'KelanCare-Setup-0.2.0.exe'), installer);
  return directory;
};

afterEach(() => {
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
  directory = '';
});

it('reads a well-formed package and hands back the bytes the signature is checked over', () => {
  const dir = packageDirectory(manifest());
  const read = readManifest(dir);

  expect(read.ok).toBe(true);
  if (!read.ok) return;
  expect(read.package.manifest.version).toBe('0.2.0');
  expect(read.package.manifest.schema.from).toEqual([['20261221150000_challenges']]);
  // The bytes, not the path: `signature.ts` verifies the signature over exactly what was read here, so a second read that could
  // see a different file is the window this closes.
  expect(read.package.manifestBytes.equals(fs.readFileSync(path.join(dir, 'manifest.json')))).toBe(true);
  expect(read.package.installerPath).toBe(path.join(dir, 'KelanCare-Setup-0.2.0.exe'));
});

it('refuses a package with no manifest', () => {
  const dir = packageDirectory(manifest(), { manifest: null });
  expect(readManifest(dir)).toEqual({
    ok: false, exitCode: 4, message: 'the update package has no manifest, so this machine cannot tell what it contains',
  });
});

it('refuses a manifest that is not JSON', () => {
  const dir = packageDirectory(manifest(), { manifest: '{ "product": "kelancare", ' });
  expect(readManifest(dir)).toEqual({ ok: false, exitCode: 4, message: "the update package's manifest cannot be read" });
});

it('refuses a manifest that is not a KelanCare update manifest', () => {
  const dir = packageDirectory(manifest({ product: 'something-else' }));
  // A well-formed manifest for another product parses; what makes it a refusal here is the shape this gate reads, and the
  // product comparison belongs to the machine step. This case is the shape: no `schema`, so nothing below can be read.
  const shapeless = packageDirectory({ product: 'something-else', version: '0.2.0' });
  expect(readManifest(shapeless)).toEqual({
    ok: false, exitCode: 4, message: "the update package's manifest is not a KelanCare update manifest",
  });
  // And a manifest whose product is another product is *readable*: exit 4 is for a package that is not what it says it is.
  const other = readManifest(dir);
  expect(other.ok).toBe(true);
});

it('refuses a package whose installer is not the one its manifest describes', () => {
  const dir = packageDirectory(manifest(), { installer: Buffer.from('a different installer') });
  expect(readManifest(dir)).toEqual({
    ok: false, exitCode: 4, message: 'the installer in the update package is not the one its manifest describes',
  });
});

it('refuses a package that does not contain the installer it names', () => {
  const dir = packageDirectory(manifest(), { installer: null });
  expect(readManifest(dir)).toEqual({
    ok: false, exitCode: 4, message: 'the update package does not contain the installer its manifest names',
  });
});

it('refuses a manifest that names a file outside the package', () => {
  const dir = packageDirectory(manifest({ installer: { file: '..\\..\\Windows\\System32\\cmd.exe', sha256: 'a'.repeat(64) } }));
  expect(readManifest(dir)).toEqual({
    ok: false, exitCode: 4, message: "the update package's manifest does not name an installer inside the package",
  });
});

it('requires every field the later steps read, and refuses a manifest that leaves one out', () => {
  expect(isUpdateManifest(manifest())).toBe(true);
  const { released_at: _dropped, ...withoutRelease } = manifest();
  expect(isUpdateManifest(withoutRelease)).toBe(false);

  expect(isUpdateManifest(manifest({ schema: { from: [], to: 'x' } }))).toBe(false);
  expect(isUpdateManifest(manifest({ schema: { from: [['a'], []], to: 'x' } }))).toBe(false);
  expect(isUpdateManifest(manifest({ schema: { from: 'a,b', to: 'x' } }))).toBe(false);
  expect(isUpdateManifest(manifest({ trust_epoch: 0 }))).toBe(false);
  expect(isUpdateManifest(manifest({ trust_epoch: 1.5 }))).toBe(false);
  expect(isUpdateManifest(manifest({ installer: { file: 'x.exe', sha256: 'not-a-digest' } }))).toBe(false);
  expect(isUpdateManifest(manifest({ released_at: '' }))).toBe(false);
  expect(isUpdateManifest(null)).toBe(false);
});

/** The digest of the fixture bytes, computed the same way the reader computes it so the "well-formed" case is not a hardcoded hex. */
function sha256OfFileOf(bytes: Buffer): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kelancare-digest-'));
  try {
    const file = path.join(dir, 'installer.bin');
    fs.writeFileSync(file, bytes);
    return sha256OfFile(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
