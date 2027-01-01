/**
 * 079 (WP-06 slice 1): the manifest an update package carries, and every way it can be wrong.
 *
 * The manifest is the only thing in the package that is allowed to be read for facts, and it is read only after its own signature has been checked
 * (`signature.ts`). Everything here is therefore about the *shape* and the *content* of the package, not about who made it: a missing file, JSON that
 * does not parse, a product that is not this one, an installer whose digest is not the one written down.
 */
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';

import { untrusted, type Refusal } from './refusal';

export interface UpdateManifest {
  product: string;
  version: string;
  /** The migration sets this package can start from. A list of sets, because a clinic may have installed at a version that carried more migrations. */
  schema: { from: string[][]; to: string };
  trust_epoch: number;
  installer: { file: string; sha256: string };
  released_at: string;
  /**
   * 079 (licence): true when this package is a security fix, which a clinic whose paid period has ended may still take.
   *
   * Optional, so every package already built still parses. It is read after the signature verifies, like every other field, and it is honoured in
   * exactly one place - the licence branch of the gate - where it can only ever widen what a lapsed clinic may take.
   */
  security?: boolean;
}

export const PRODUCT = 'kelancare';
export const MANIFEST_FILE = 'manifest.json';
export const MANIFEST_SIGNATURE_FILE = 'manifest.json.sig';

export type ManifestRead = { ok: true; manifest: UpdateManifest; installerPath: string } | { ok: false; refusal: Refusal };

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item.length > 0);

/** `0.2.0`, and not `v0.2.0`, `0.2` or a date: the version in the installer's file name and in the installation's own `package.json` are this shape. */
const VERSION = /^\d+\.\d+\.\d+$/;

export const readManifest = (packageDir: string): ManifestRead => {
  const manifestPath = path.join(packageDir, MANIFEST_FILE);
  if (!fs.existsSync(manifestPath)) {
    return { ok: false, refusal: untrusted(`the update package has no ${MANIFEST_FILE}, so there is nothing to verify`) };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return { ok: false, refusal: untrusted(`the update package's ${MANIFEST_FILE} is not readable JSON`) };
  }

  const manifest = parsed as Partial<UpdateManifest>;
  // A manifest this reader does not recognise as a kelancare manifest is not a package for another product - that is `evaluateProduct`'s refusal, code
  // 3, and it needs a manifest that is well formed. This one is malformed, so it cannot be trusted at all.
  if (typeof manifest !== 'object' || manifest === null || typeof manifest.product !== 'string' || manifest.product.length === 0) {
    return { ok: false, refusal: untrusted(`the update package's ${MANIFEST_FILE} is not a manifest this product can read`) };
  }
  if (typeof manifest.version !== 'string' || !VERSION.test(manifest.version)) {
    return { ok: false, refusal: untrusted(`the update package's version is not a version this product can read`) };
  }
  const schema = manifest.schema;
  if (!schema || !Array.isArray(schema.from) || schema.from.length === 0 || !schema.from.every(isStringArray) || typeof schema.to !== 'string') {
    return { ok: false, refusal: untrusted(`the update package's schema section is not one this product can read`) };
  }
  if (typeof manifest.trust_epoch !== 'number' || !Number.isInteger(manifest.trust_epoch) || manifest.trust_epoch < 1) {
    return { ok: false, refusal: untrusted(`the update package's trust epoch is not one this product can read`) };
  }
  // A field that is present and is not a boolean is a manifest this reader will not guess about: a string "false" read as truthy would let a feature
  // release through a lapsed clinic's gate on a typo.
  if (manifest.security !== undefined && typeof manifest.security !== 'boolean') {
    return { ok: false, refusal: untrusted(`the update package's security flag is not one this product can read`) };
  }
  const installer = manifest.installer;
  if (!installer || typeof installer.file !== 'string' || installer.file.length === 0 || typeof installer.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(installer.sha256)) {
    return { ok: false, refusal: untrusted(`the update package's installer section is not one this product can read`) };
  }

  // The name comes from the manifest, so it is a path an attacker chooses. `..\..\Windows\System32\x.exe` is a file this package does not carry, and
  // in slice 2 the file named here is the one that gets executed: refused at the door rather than resolved and hoped about.
  const packageRoot = path.resolve(packageDir);
  const installerPath = path.resolve(packageRoot, installer.file);
  const relative = path.relative(packageRoot, installerPath);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    return { ok: false, refusal: untrusted('the update package names an installer outside itself') };
  }
  if (!fs.existsSync(installerPath)) {
    return { ok: false, refusal: untrusted(`the update package names an installer that is not in it: ${installer.file}`) };
  }
  const digest = createHash('sha256').update(fs.readFileSync(installerPath)).digest('hex');
  if (digest.toLowerCase() !== installer.sha256.toLowerCase()) {
    return { ok: false, refusal: untrusted(`the installer in the update package is not the one its manifest describes`) };
  }

  return { ok: true, manifest: manifest as UpdateManifest, installerPath };
};

/**
 * The manifest's bytes, hashed: what a signature verdict has to be bound to.
 *
 * A detached signature proves that *some* manifest was signed by the trusted key. It says nothing about which manifest this machine is holding, and the
 * verdict travels as a file of its own (`--signature`), so a verdict obtained for one package would otherwise verify any other package it was handed
 * beside - the manifest in the second package never having been signed at all. The digest is computed here, from the bytes in the package directory the
 * gate was actually pointed at, and compared with the one the verdict recorded.
 */
export const manifestDigest = (packageDir: string): { ok: true; sha256: string } | { ok: false; refusal: Refusal } => {
  const manifestPath = path.join(packageDir, MANIFEST_FILE);
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(manifestPath);
  } catch {
    return { ok: false, refusal: untrusted(`the update package's ${MANIFEST_FILE} could not be read, so the signature verdict cannot be bound to it`) };
  }
  return { ok: true, sha256: createHash('sha256').update(bytes).digest('hex') };
};

/** A well-formed manifest for another product: authentic, and simply not for this installation. */
export const evaluateProduct = (manifest: UpdateManifest, installed: { product: string; version: string }): Refusal | null =>
  manifest.product === installed.product
    ? null
    : {
        code: 3,
        message: `the update package is for ${manifest.product} ${manifest.version}, and this installation is ${installed.product} ${installed.version}`,
      };
