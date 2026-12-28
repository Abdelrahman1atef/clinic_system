/**
 * 079 (WP-06 slice 1, task 2): the two signature checks, with Windows' own cryptography replaced by a recorded answer.
 *
 * What is asserted here is the part this repository owns: which check runs first, which sentence each failure produces, and
 * which exit code it carries. The cryptography itself is `SignedCms` and `Get-AuthenticodeSignature`, exercised for real by the
 * Windows step (task 6); a unit test that re-implemented them would be testing the re-implementation.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { readManifest, sha256OfFile } from '../../src/cli/update/manifest';
import { readTrust, verifyInstallerSignature, verifyManifestSignature, verifySignatures } from '../../src/cli/update/signature';

const installerBytes = Buffer.from('MZ synthetic installer');
let directory = '';

const build = (over: { trustEpoch?: number } = {}) => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kelancare-signature-'));
  const installer = path.join(directory, 'KelanCare-Setup-0.2.0.exe');
  fs.writeFileSync(installer, installerBytes);
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({
    product: 'kelancare', version: '0.2.0',
    schema: { from: [['20261221150000_challenges']], to: '20261230090000_inventory' },
    trust_epoch: over.trustEpoch ?? 1,
    installer: { file: 'KelanCare-Setup-0.2.0.exe', sha256: sha256OfFile(installer) },
    released_at: '2026-12-30T09:00:00Z',
  }));
  const read = readManifest(directory);
  if (!read.ok) throw new Error('the fixture package must read');
  return read.package;
};

/** A runner that answers every call the same way, so a case states the answer it is testing rather than a sequence. */
const answering = (code: number | null, stdout: string, stderr = '') => async () => ({ code, stdout, stderr });

const trustFile = (body: unknown): string => {
  const file = path.join(directory, 'update-trust.json');
  fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
  return file;
};

afterEach(() => {
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
  directory = '';
});

it('refuses a package whose manifest carries no signature at all', async () => {
  const update = build();
  expect(await verifyManifestSignature(update, answering(0, 'OK'))).toEqual({
    ok: false, exitCode: 4, message: "the update package's manifest is not signed, and this machine only applies signed updates",
  });
});

it('refuses a signature it cannot decode, with the same sentence as no signature', async () => {
  const update = build();
  fs.writeFileSync(`${update.manifestPath}.sig`, 'not a pkcs7 blob');
  expect(await verifyManifestSignature(update, answering(1, '', 'Exception calling "Decode"'))).toEqual({
    ok: false, exitCode: 4, message: "the update package's manifest is not signed, and this machine only applies signed updates",
  });
});

it('refuses a manifest that was changed after it was signed', async () => {
  const update = build();
  fs.writeFileSync(`${update.manifestPath}.sig`, 'a pkcs7 blob');
  expect(await verifyManifestSignature(update, answering(2, 'BADSIG The hash value is not correct.'))).toEqual({
    ok: false, exitCode: 4, message: "the update package's manifest does not match its signature",
  });
});

it('accepts a manifest whose signature verifies', async () => {
  const update = build();
  fs.writeFileSync(`${update.manifestPath}.sig`, 'a pkcs7 blob');
  expect(await verifyManifestSignature(update, answering(0, 'OK'))).toEqual({ ok: true });
});

it('reads a trust file and normalises the thumbprints it will compare against', () => {
  build();
  const file = trustFile({ epoch: 2, certificate_thumbprints: ['aa bb cc', 'DDEEFF'], require_signature: true });
  expect(readTrust(file)).toEqual({ ok: true, trust: { epoch: 2, certificate_thumbprints: ['AABBCC', 'DDEEFF'] } });
});

it('treats an absent, unreadable or empty trust file as no certificate configured, which is exit 3', () => {
  build();
  const none = { ok: false, exitCode: 3, message: 'no signing certificate is configured on this machine, so no update can be applied' };
  expect(readTrust(path.join(directory, 'absent.json'))).toEqual(none);
  expect(readTrust(trustFile('{ not json'))).toEqual(none);
  expect(readTrust(trustFile({ epoch: 1, certificate_thumbprints: [] }))).toEqual(none);
});

it('names the installer refusal each Authenticode status means', async () => {
  const update = build();
  const trust = { epoch: 1, certificate_thumbprints: ['AABB'] };
  expect(await verifyInstallerSignature(update, trust, answering(0, 'STATUS=NotSigned'))).toEqual({
    ok: false, exitCode: 4, message: 'the update package carries no signature, and this machine only applies signed updates',
  });
  expect(await verifyInstallerSignature(update, trust, answering(0, 'STATUS=HashMismatch'))).toEqual({
    ok: false, exitCode: 4, message: "the installer's signature does not match the installer, so it changed after it was signed",
  });
  expect(await verifyInstallerSignature(update, trust, answering(0, 'STATUS=NotTrusted\nTHUMBPRINT=AABB'))).toEqual({
    ok: false, exitCode: 4, message: 'the update package is signed, but not by a certificate this machine trusts',
  });
});

it('accepts only a valid signature whose signer this machine lists', async () => {
  const update = build();
  const trust = { epoch: 1, certificate_thumbprints: ['AABBCC'] };
  expect(await verifyInstallerSignature(update, trust, answering(0, 'STATUS=Valid\nTHUMBPRINT=AABBCC'))).toEqual({ ok: true });
  expect(await verifyInstallerSignature(update, trust, answering(0, 'STATUS=Valid\nTHUMBPRINT=DDEEFF'))).toEqual({
    ok: false, exitCode: 4, message: 'the update package is signed, but not by a certificate this machine trusts',
  });
  // A signature Windows calls Valid with no certificate to compare is not a pass: the thumbprint is what the list is compared to.
  expect(await verifyInstallerSignature(update, trust, answering(0, 'STATUS=Valid'))).toEqual({
    ok: false, exitCode: 4, message: 'the update package is signed, but not by a certificate this machine trusts',
  });
});

it('checks the manifest signature before it reads the trust file, and refuses an older trust epoch', async () => {
  const update = build({ trustEpoch: 1 });
  fs.writeFileSync(`${update.manifestPath}.sig`, 'a pkcs7 blob');
  const file = trustFile({ epoch: 2, certificate_thumbprints: ['AABBCC'] });
  // The epoch is part of the package's trustworthiness, so it is exit 4 and it is decided before the installer is looked at.
  expect(await verifySignatures(update, file, answering(0, 'OK'))).toEqual({
    ok: false, exitCode: 4, message: 'the update package was signed under an older trust epoch than this machine accepts',
  });
});

it('answers no certificate configured before it ever looks at the installer', async () => {
  const update = build();
  fs.writeFileSync(`${update.manifestPath}.sig`, 'a pkcs7 blob');
  const calls: string[] = [];
  const run = async (_file: string, args: string[]) => {
    calls.push(args.join(' '));
    return { code: 0, stdout: 'OK', stderr: '' };
  };
  const verdict = await verifySignatures(update, path.join(directory, 'absent.json'), run);
  expect(verdict).toEqual({ ok: false, exitCode: 3, message: 'no signing certificate is configured on this machine, so no update can be applied' });
  // One call: the manifest signature. The installer's Authenticode check never ran, because there is nothing to compare it to.
  expect(calls).toHaveLength(1);
});

it('accepts a package that is signed, trusted and current', async () => {
  const update = build({ trustEpoch: 2 });
  fs.writeFileSync(`${update.manifestPath}.sig`, 'a pkcs7 blob');
  const file = trustFile({ epoch: 2, certificate_thumbprints: ['AABBCC'] });
  let call = 0;
  const run = async () => {
    call += 1;
    return call === 1 ? { code: 0, stdout: 'OK', stderr: '' } : { code: 0, stdout: 'STATUS=Valid\nTHUMBPRINT=AABBCC', stderr: '' };
  };
  expect(await verifySignatures(update, file, run)).toEqual({ ok: true });
  expect(call).toBe(2);
});
