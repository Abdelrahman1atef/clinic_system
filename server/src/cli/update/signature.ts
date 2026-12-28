/**
 * 079 (WP-06 slice 1, task 2): the two signatures, in the order that makes the second one mean anything.
 *
 * `manifest.json.sig` is checked first, over the exact bytes `manifest.ts` read. A package whose manifest does not match its
 * signature is never read for its facts: everything below - the version, the schema sets, the installer's digest - is text
 * that a signature has just vouched for, and reading it before that check is reading whatever arrived.
 *
 * The installer's Authenticode signature is checked second, and its signing certificate must be one this machine lists. The
 * absence of a trust file is not "skip the check": it is exit `3`, the package is fine and this machine cannot verify it. That
 * is the deliberate rule from `spec.md` §5.5 - an update path that runs without a certificate is the same hole as a check
 * nobody reads.
 *
 * Windows does the cryptography (`SignedCms`, `Get-AuthenticodeSignature`), because both are present on every supported Windows
 * and need no module - the same reason the native stack uses `Get-FileHash`. This file owns the command lines, the parsing and
 * the sentences, and takes the runner as a parameter so the refusals are unit-testable without a certificate.
 */

import fs from 'fs';

import type { UpdatePackage } from './manifest';

/** What `Configuration\update-trust.json` says. Task 7 validates its shape; this reads the two facts a signature needs. */
export interface UpdateTrust {
  epoch: number;
  certificate_thumbprints: string[];
}

export type SignatureVerdict = { ok: true } | { ok: false; exitCode: 3 | 4; message: string };

/** The one thing this file needs from a child process: it ran, and what it said. */
export interface SignatureRun {
  (file: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }>;
}

const refuse = (exitCode: 3 | 4, message: string): SignatureVerdict => ({ ok: false, exitCode, message });

/** PowerShell single-quoted literal: the only escape inside one is a doubled quote. */
const literal = (value: string): string => `'${value.replace(/'/g, "''")}'`;

/** The first line PowerShell wrote that is not one of its own decorations - the same reading `restore.ts` uses. */
const saidBy = (result: { stdout: string; stderr: string; code: number | null }): string =>
  (result.stderr || result.stdout)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== '' && !line.startsWith('+') && !line.startsWith('At line')) ?? `powershell exited ${result.code}`;

/**
 * The trust file, or the reason this machine cannot verify anything. A file with no thumbprints is the same state as no file:
 * the machine has nothing to compare against, so it cannot accept a package, and saying "trusted" here would be inventing one.
 */
export const readTrust = (trustPath: string): { ok: true; trust: UpdateTrust } | { ok: false; exitCode: 3; message: string } => {
  const none = 'no signing certificate is configured on this machine, so no update can be applied';
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(trustPath, 'utf8'));
  } catch {
    return { ok: false, exitCode: 3, message: none };
  }
  const record = parsed as { epoch?: unknown; certificate_thumbprints?: unknown };
  const thumbprints = Array.isArray(record.certificate_thumbprints)
    ? record.certificate_thumbprints.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
    : [];
  if (thumbprints.length === 0) return { ok: false, exitCode: 3, message: none };
  const epoch = typeof record.epoch === 'number' && Number.isInteger(record.epoch) ? record.epoch : 1;
  return { ok: true, trust: { epoch, certificate_thumbprints: thumbprints.map((entry) => entry.replace(/\s+/g, '').toUpperCase()) } };
};

/**
 * The detached PKCS#7 over the manifest.
 *
 * `Decode` reads the signature blob and `CheckSignature($true)` verifies it against the content that was set from the bytes on
 * disk, including the chain. Two different failures, two different sentences: a package with no signature at all is not the
 * same thing as a package whose manifest was edited after it was signed, and the person reading the line acts differently.
 */
export const verifyManifestSignature = async (update: UpdatePackage, run: SignatureRun): Promise<SignatureVerdict> => {
  const signaturePath = `${update.manifestPath}.sig`;
  if (!fs.existsSync(signaturePath)) {
    return refuse(4, "the update package's manifest is not signed, and this machine only applies signed updates");
  }
  const command = [
    '$ErrorActionPreference = "Stop"',
    '$signed = [System.Security.Cryptography.Pkcs.SignedCms]::new($true)',
    `$signed.Decode([System.IO.File]::ReadAllBytes(${literal(signaturePath)}))`,
    `$signed.Content = [System.IO.File]::ReadAllBytes(${literal(update.manifestPath)})`,
    'try { $signed.CheckSignature($true) } catch { Write-Output ("BADSIG " + $_.Exception.Message); exit 2 }',
    'Write-Output "OK"',
  ].join('; ');
  const result = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]);
  if (result.code === 0 && /(^|\r?\n)OK(\r?\n|$)/.test(result.stdout)) return { ok: true };
  // `Decode` failing on bytes that are not a signature at all is "not signed" - the package carries something this machine
  // cannot read as a signature, which is the state the sentence names. A signature that decodes and does not verify is the
  // manifest having changed.
  if (/BADSIG/.test(result.stdout) || result.code === 2) {
    return refuse(4, "the update package's manifest does not match its signature");
  }
  return refuse(4, "the update package's manifest is not signed, and this machine only applies signed updates");
};

/** `Get-AuthenticodeSignature`'s status, as the sentence a person reads. */
const installerRefusal = (status: string): SignatureVerdict => {
  if (status === 'NotSigned') {
    return refuse(4, 'the update package carries no signature, and this machine only applies signed updates');
  }
  if (status === 'HashMismatch') {
    return refuse(4, "the installer's signature does not match the installer, so it changed after it was signed");
  }
  // NotTrusted, UnknownError, and anything Windows adds later: the machine cannot establish who signed it, which is the same
  // answer for the person reading it.
  return refuse(4, 'the update package is signed, but not by a certificate this machine trusts');
};

/**
 * The installer's Authenticode signature, and the signer against the machine's list.
 *
 * The thumbprint comparison is done here rather than in PowerShell so the rule - membership in the configured list, compared
 * without spaces and in one case - is visible in the same file as the sentence it produces.
 */
export const verifyInstallerSignature = async (update: UpdatePackage, trust: UpdateTrust, run: SignatureRun): Promise<SignatureVerdict> => {
  const command = [
    '$ErrorActionPreference = "Stop"',
    `$signature = Get-AuthenticodeSignature -LiteralPath ${literal(update.installerPath)}`,
    'Write-Output ("STATUS=" + $signature.Status)',
    'if ($signature.SignerCertificate) { Write-Output ("THUMBPRINT=" + $signature.SignerCertificate.Thumbprint) }',
  ].join('; ');
  const result = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]);
  if (result.code !== 0) {
    return refuse(4, 'the update package is signed, but not by a certificate this machine trusts');
  }
  const status = /STATUS=(\S+)/.exec(result.stdout)?.[1] ?? 'UnknownError';
  if (status !== 'Valid') return installerRefusal(status);
  const thumbprint = (/THUMBPRINT=([0-9A-Fa-f]+)/.exec(result.stdout)?.[1] ?? '').replace(/\s+/g, '').toUpperCase();
  if (thumbprint === '' || !trust.certificate_thumbprints.includes(thumbprint)) {
    return refuse(4, 'the update package is signed, but not by a certificate this machine trusts');
  }
  return { ok: true };
};

/**
 * Both checks, in the order `spec.md` §5.2 states, with the trust file read once. The caller decides what to do with the
 * verdict; this function only produces it.
 */
export const verifySignatures = async (
  update: UpdatePackage,
  trustPath: string,
  run: SignatureRun,
): Promise<SignatureVerdict> => {
  const manifestVerdict = await verifyManifestSignature(update, run);
  if (!manifestVerdict.ok) return manifestVerdict;
  const trust = readTrust(trustPath);
  if (!trust.ok) return trust;
  // The epoch is a property of the package's signature rather than of this file: a package signed under an older epoch is
  // exit 4, "the package cannot be trusted", which is why the comparison lives here and not in the machine step.
  if (update.manifest.trust_epoch < trust.trust.epoch) {
    return refuse(4, 'the update package was signed under an older trust epoch than this machine accepts');
  }
  return verifyInstallerSignature(update, trust.trust, run);
};
