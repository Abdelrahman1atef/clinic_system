/**
 * 079 (WP-06 slice 1, task 1): what an update package says about itself, and every way it can fail to say it.
 *
 * The gate's first job is to answer "is this the package it claims to be" without believing anything in it. So this reader is
 * deliberately narrow: it parses `manifest.json`, checks the shape of every field the later steps will read, and hashes the
 * installer the manifest names. It does not verify a signature (that is `signature.ts`, and it runs on these bytes first), it
 * does not look at the machine, and it decides nothing about whether this installation may take the update.
 *
 * Every failure here is exit `4` - "the package cannot be trusted" - because each one means the package is not the thing it
 * says it is. A well-formed manifest for another product is *not* one of these: it is a good package that this machine cannot
 * take, exit `3`, and it belongs to the comparison in `machine.ts`.
 */

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';

/** The product this gate updates. A manifest naming anything else is a different package, not a broken one. */
export const PRODUCT = 'kelancare';

export interface UpdateManifest {
  product: string;
  version: string;
  schema: { from: string[][]; to: string };
  trust_epoch: number;
  installer: { file: string; sha256: string };
  released_at: string;
}

export interface UpdatePackage {
  directory: string;
  manifest: UpdateManifest;
  manifestPath: string;
  manifestBytes: Buffer;
  installerPath: string;
}

export type ManifestRead =
  | { ok: true; package: UpdatePackage }
  /** Exit `4` always: nothing here can be a package this machine should install. */
  | { ok: false; exitCode: 4; message: string };

const refuse = (message: string): ManifestRead => ({ ok: false, exitCode: 4, message });

/** A hex digest of a file, read in one pass so a large installer is not held in memory twice. */
export const sha256OfFile = (file: string): string => {
  const hash = createHash('sha256');
  const handle = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let read = fs.readSync(handle, buffer, 0, buffer.length, null);
    while (read > 0) {
      hash.update(buffer.subarray(0, read));
      read = fs.readSync(handle, buffer, 0, buffer.length, null);
    }
  } finally {
    fs.closeSync(handle);
  }
  return hash.digest('hex');
};

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string' && entry.length > 0);

/** `schema.from` is a list of migration sets: each set is a list of migration names, compared as a set later. */
const isMigrationSets = (value: unknown): value is string[][] =>
  Array.isArray(value) && value.length > 0 && value.every(isStringArray);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The shape check, separated from the file work so a test can hand it a parsed object and nothing else. A field the later
 * steps read is required here: a manifest that leaves one out would otherwise fail later as a crash rather than a refusal.
 */
export const isUpdateManifest = (value: unknown): value is UpdateManifest => {
  if (!isRecord(value)) return false;
  const { product, version, schema, trust_epoch: trustEpoch, installer, released_at: releasedAt } = value;
  if (typeof product !== 'string' || typeof version !== 'string') return false;
  if (!isRecord(schema) || !isMigrationSets(schema.from) || typeof schema.to !== 'string' || schema.to.length === 0) return false;
  if (typeof trustEpoch !== 'number' || !Number.isInteger(trustEpoch) || trustEpoch < 1) return false;
  if (!isRecord(installer) || typeof installer.file !== 'string' || installer.file.length === 0) return false;
  if (typeof installer.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(installer.sha256.toLowerCase())) return false;
  return typeof releasedAt === 'string' && releasedAt.length > 0;
};

/**
 * Read a package directory. The order matters and is the one `spec.md` §5 states: the manifest exists and parses, the installer
 * it names exists, and the installer's digest is the one the manifest carries. The signature is checked on these bytes next.
 */
export const readManifest = (directory: string): ManifestRead => {
  const manifestPath = path.join(directory, 'manifest.json');
  let manifestBytes: Buffer;
  try {
    manifestBytes = fs.readFileSync(manifestPath);
  } catch {
    return refuse('the update package has no manifest, so this machine cannot tell what it contains');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestBytes.toString('utf8'));
  } catch {
    return refuse("the update package's manifest cannot be read");
  }

  if (!isUpdateManifest(parsed)) {
    return refuse("the update package's manifest is not a KelanCare update manifest");
  }

  // The file the manifest names, and only that file: a name with a separator in it would let a package point at anything on
  // the machine, and the manifest is the one thing in the package written by whoever built it.
  if (parsed.installer.file !== path.basename(parsed.installer.file)) {
    return refuse("the update package's manifest does not name an installer inside the package");
  }
  const installerPath = path.join(directory, parsed.installer.file);
  if (!fs.existsSync(installerPath)) {
    return refuse('the update package does not contain the installer its manifest names');
  }

  const digest = sha256OfFile(installerPath);
  if (digest !== parsed.installer.sha256.toLowerCase()) {
    return refuse('the installer in the update package is not the one its manifest describes');
  }

  return { ok: true, package: { directory, manifest: parsed, manifestPath, manifestBytes, installerPath } };
};
