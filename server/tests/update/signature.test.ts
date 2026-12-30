/** 079 (WP-06 slice 1, task 2): the two signature checks, and the one boundary that keeps them apart from the machine's checks. */
import fs from 'fs';
import os from 'os';
import path from 'path';

import { bindSignatureToPackage, evaluateSignature, KNOWN_SIGNATURE_STATES, type SignatureState } from '../../src/cli/update/signature';
import { manifestDigest, MANIFEST_FILE } from '../../src/cli/update/manifest';
import type { UpdateTrust } from '../../src/cli/update/trust';
import { TRUST_FILE_BODY } from './fixtures';

const trust: UpdateTrust = { ...TRUST_FILE_BODY };
const SIGNER = TRUST_FILE_BODY.certificate_thumbprints[0];
const STRANGER = '0000000000000000000000000000000000000000';

describe('the signature checks (WP-06 slice 1, task 2)', () => {
  it('refuses a missing manifest signature, exit 4 (A0)', () => {
    expect(evaluateSignature({ kind: 'manifest-signature-missing' }, trust)).toEqual({
      code: 4,
      message: "the update package's manifest is not signed, and this machine only applies signed updates",
    });
  });

  it('refuses a manifest that does not match its signature, exit 4 (A4)', () => {
    expect(evaluateSignature({ kind: 'manifest-signature-mismatch' }, trust)).toEqual({
      code: 4,
      message: "the update package's manifest does not match its signature",
    });
  });

  it('refuses an unsigned installer, exit 4 (A2)', () => {
    expect(evaluateSignature({ kind: 'installer-unsigned', manifestThumbprint: SIGNER }, trust)).toEqual({
      code: 4,
      message: 'the update package carries no signature, and this machine only applies signed updates',
    });
  });

  it('refuses a signer this machine does not trust, exit 4 (A3)', () => {
    const state: SignatureState = { kind: 'installer-signed-by', manifestThumbprint: SIGNER, thumbprint: STRANGER };
    expect(evaluateSignature(state, trust)).toEqual({
      code: 4,
      message: 'the update package is signed, but not by a certificate this machine trusts',
    });
  });

  it('refuses a manifest signed by a certificate this machine does not trust, exit 4, even when the installer is genuine', () => {
    // The downgrade path: a real vendor installer, a manifest written by whoever is attacking, signed a minute ago. The installer's thumbprint is in
    // the trust file; the manifest's is not, and the manifest is where the version, the schema sets and the epoch live.
    expect(evaluateSignature({ kind: 'installer-signed-by', manifestThumbprint: STRANGER, thumbprint: SIGNER }, trust)).toEqual({
      code: 4,
      message: "the update package's manifest is signed, but not by a certificate this machine trusts",
    });
  });

  it('asks about the manifest before the installer, so an untrusted manifest hides nothing behind a trusted installer', () => {
    for (const state of [
      { kind: 'installer-unsigned', manifestThumbprint: STRANGER },
      { kind: 'installer-hash-mismatch', manifestThumbprint: STRANGER },
      { kind: 'installer-signature-error', manifestThumbprint: STRANGER, reason: 'x' },
    ] as SignatureState[]) {
      expect(evaluateSignature(state, trust)?.message).toBe("the update package's manifest is signed, but not by a certificate this machine trusts");
    }
  });

  it('accepts the signer the trust file names, and only that one', () => {
    expect(evaluateSignature({ kind: 'installer-signed-by', manifestThumbprint: SIGNER, thumbprint: SIGNER }, trust)).toBeNull();
  });

  it('refuses an installer changed after signing (HashMismatch), exit 4', () => {
    expect(evaluateSignature({ kind: 'installer-hash-mismatch', manifestThumbprint: SIGNER }, trust)).toEqual({
      code: 4,
      message: 'the update package carries a signature that does not match its installer, so it was changed after signing',
    });
  });

  it('refuses a signature check that could not finish, and says why, exit 4', () => {
    const refusal = evaluateSignature({ kind: 'installer-signature-error', manifestThumbprint: SIGNER, reason: 'the trust chain could not be built' }, trust);
    expect(refusal?.code).toBe(4);
    expect(refusal?.message).toContain('the trust chain could not be built');
  });
});

describe('the state vocabulary (WP-06 slice 1)', () => {
  it('refuses a state this product does not know, rather than trusting it', () => {
    // The state arrives as JSON written by `verify-update.ps1` and is cast at `cli.ts`, so a kind added on the PowerShell side and not here would flow
    // through this switch. Every other branch of this file refuses; the default must too, or a drift between the two vocabularies becomes "accepted".
    const unknown = { kind: 'installer-signed-by-somebody' } as unknown as SignatureState;
    expect(evaluateSignature(unknown, trust)).toEqual({
      code: 4,
      message: 'this machine does not recognise the signature state it was given, so the package cannot be trusted',
    });
  });

  it('knows every state the PowerShell side can produce', () => {
    // The list was built by hand, so it failed only when somebody removed a state here - not when `verify-update.ps1` gained one, which is the drift
    // this case is named for. It now reads the script the state actually comes from: every `kind = '...'` literal there has to be a state this product
    // knows. The count assertion means an empty scan cannot pass.
    const script = fs.readFileSync(path.resolve(__dirname, '../../../deploy/windows/update/verify-update.ps1'), 'utf8');
    const produced = [...script.matchAll(/kind\s*=\s*'([a-z-]+)'/g)].map((match) => match[1]);
    expect(produced.length).toBeGreaterThanOrEqual(5);
    const unknown = produced.filter((kind) => !KNOWN_SIGNATURE_STATES.includes(kind as SignatureState['kind']));
    expect(unknown).toEqual([]);
    for (const kind of produced) {
      const refusal = evaluateSignature({ kind } as unknown as SignatureState, trust);
      // Recognised: it may still be refused, for its own reason, but never as an unknown state.
      expect(refusal?.message ?? '').not.toContain('does not recognise the signature state');
    }
  });
});

describe('the signature verdict is bound to the package it was computed over', () => {
  const scratch = (name: string, body: string): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kelancare-bind-'));
    fs.writeFileSync(path.join(dir, name), body);
    return dir;
  };

  it('reads the digest of the manifest the gate was pointed at', () => {
    const dir = scratch(MANIFEST_FILE, '{"product":"kelancare"}');
    const digest = manifestDigest(dir);
    expect(digest.ok).toBe(true);
    if (!digest.ok) return;
    // The same bytes, hashed independently here: the value under test is the one the verdict is compared with, so it has to be the bytes on disk.
    const expected = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(dir, MANIFEST_FILE))).digest('hex');
    expect(digest.sha256).toBe(expected);
    expect(digest.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses a package with no manifest to bind the verdict to', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kelancare-bind-'));
    const digest = manifestDigest(dir);
    expect(digest.ok).toBe(false);
    if (digest.ok) return;
    expect(digest.refusal.code).toBe(4);
  });

  it('accepts a verdict whose digest is the manifest in the package, in either case', () => {
    const dir = scratch(MANIFEST_FILE, '{"product":"kelancare"}');
    const digest = manifestDigest(dir);
    if (!digest.ok) throw new Error('the fixture has no manifest');
    expect(bindSignatureToPackage({ kind: 'installer-signed-by', manifestSha256: digest.sha256 }, digest.sha256)).toBeNull();
    expect(bindSignatureToPackage({ kind: 'installer-signed-by', manifestSha256: digest.sha256.toUpperCase() }, digest.sha256)).toBeNull();
  });

  it('refuses a verdict that does not say which manifest it was computed over', () => {
    // The replay this closes: a genuine verdict for a genuine package, written to a file and handed to the gate beside a package whose manifest was
    // never signed. Without the digest the verdict would verify the second package on the strength of the first.
    const refusal = bindSignatureToPackage({ kind: 'installer-signed-by', manifestThumbprint: SIGNER, thumbprint: SIGNER }, 'a'.repeat(64));
    expect(refusal?.code).toBe(4);
    expect(refusal?.message).toContain('does not say which manifest it was computed over');
    expect(bindSignatureToPackage(null, 'a'.repeat(64))?.code).toBe(4);
    expect(bindSignatureToPackage({ manifestSha256: 'not-a-digest' }, 'a'.repeat(64))?.code).toBe(4);
  });

  it('refuses a verdict computed over a different manifest', () => {
    const mine = scratch(MANIFEST_FILE, '{"product":"kelancare","version":"0.2.0"}');
    const theirs = scratch(MANIFEST_FILE, '{"product":"kelancare","version":"0.3.0"}');
    const mineDigest = manifestDigest(mine);
    const theirDigest = manifestDigest(theirs);
    if (!mineDigest.ok || !theirDigest.ok) throw new Error('the fixtures have no manifest');
    expect(mineDigest.sha256).not.toBe(theirDigest.sha256);
    const refusal = bindSignatureToPackage({ kind: 'installer-signed-by', manifestSha256: theirDigest.sha256 }, mineDigest.sha256);
    expect(refusal?.code).toBe(4);
    expect(refusal?.message).toContain('computed over a different manifest');
  });
});
