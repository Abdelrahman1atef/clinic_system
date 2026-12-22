/**
 * 079 (WP-06 slice 1): fixture packages and machines, so every refusal in `spec.md` §4.3 is a case rather than a hope.
 *
 * A package here is a real directory on disk with a real manifest and a real installer whose digest the manifest carries: the digest check is part of
 * the gate, and a fixture that skipped it would prove the reader against something no gate ever sees.
 */
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

import type { UpdateManifest } from '../../src/cli/update/manifest';

export const tmpDir = (label: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `kelancare-${label}-`));

export const INSTALLER_BYTES = Buffer.from('the installer this manifest describes\n');
export const OTHER_BYTES = Buffer.from('an installer nobody signed\n');

export const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

export const SET_ONE = ['20261221150000_challenges', '20261222040000_limit_notice_claims'];
export const SET_TWO = ['20261222040000_limit_notice_claims'];

export const manifestFor = (overrides: Partial<UpdateManifest> = {}): UpdateManifest => ({
  product: 'kelancare',
  version: '0.2.0',
  schema: { from: [SET_ONE, SET_TWO], to: '20261230090000_inventory' },
  trust_epoch: 1,
  installer: { file: 'KelanCare-Setup-0.2.0.exe', sha256: sha256(INSTALLER_BYTES) },
  released_at: '2026-12-30T09:00:00Z',
  ...overrides,
});

export interface Fixture {
  dir: string;
  manifest: UpdateManifest;
  manifestPath: string;
  installerPath: string;
}

/** A package directory holding the manifest and the installer its digest names. `raw` replaces the manifest's text entirely when given. */
export const makePackage = (options: { manifest?: UpdateManifest; raw?: string; omitManifest?: boolean; installer?: Buffer } = {}): Fixture => {
  const dir = tmpDir('package');
  const manifest = options.manifest ?? manifestFor();
  const installer = options.installer ?? INSTALLER_BYTES;
  const manifestPath = path.join(dir, 'manifest.json');
  if (!options.omitManifest) {
    fs.writeFileSync(manifestPath, options.raw ?? JSON.stringify(manifest, null, 2));
  }
  const installerPath = path.join(dir, manifest.installer.file);
  fs.writeFileSync(installerPath, installer);
  return { dir, manifest, manifestPath, installerPath };
};

/** An installation directory carrying the installed version the way the installer wrote it. */
export const makeInstallation = (version = '0.1.0'): string => {
  const dir = tmpDir('installation');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'kelancare', version }, null, 2));
  return dir;
};

export const TRUST_FILE_BODY = { epoch: 1, certificate_thumbprints: ['A1B2C3D4E5F60718293A4B5C6D7E8F9012345678'], require_signature: true };

/**
 * A `Configuration` directory. `null` writes no trust file at all, which is the state of every clinic machine today. `installedVersion` writes the
 * installer's own record beside it, which is where the gate reads the installed version from.
 */
export const makeConfiguration = (body: unknown | null = TRUST_FILE_BODY, options: { installedVersion?: string } = {}): string => {
  const dir = tmpDir('configuration');
  if (body !== null) fs.writeFileSync(path.join(dir, 'update-trust.json'), JSON.stringify(body, null, 2));
  if (options.installedVersion) {
    fs.writeFileSync(path.join(dir, 'installation.json'), JSON.stringify({ version: options.installedVersion, installed_at: '2026-12-22T09:00:00Z' }));
  }
  return dir;
};

export const GIB = 1024 ** 3;
