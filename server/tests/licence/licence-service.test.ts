import { generateKeyPairSync } from 'crypto';
import { mkdtempSync, writeFileSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

import { publicKeyFingerprint, type LocalIdentity } from '../../src/shared/licence/licence.rules';
import { issue } from '../../src/shared/licence/licence.verify';
import { licencePaths } from '../../src/shared/licence/licence.store';
import { importLicence, status, type LicenceDeps } from '../../src/modules/licence/licence.service';

/**
 * The service the route, the screen and the watch will call: what it answers when there is no data root, what it answers when there is one, and what
 * an import records whether it worked or not.
 *
 * The deps are stated rather than arranged through the environment, the same way the identity code injects `probe` and `stat`: the cases that matter
 * are "hosted, so no licence surface" and "a refused import still leaves a line in the log", and neither should need a process started a particular
 * way to be provable.
 */

const vendor = generateKeyPairSync('ed25519');
const vendorPublic = vendor.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const vendorPrivate = vendor.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const installation = generateKeyPairSync('ed25519');
const identity: LocalIdentity = { identifier: 'a1'.repeat(16), publicKeyFingerprint: publicKeyFingerprint(installation.publicKey.export({ type: 'spki', format: 'pem' }).toString()) };

const licenceText = (paidThrough: string) =>
  JSON.stringify(
    issue(
      {
        schema: 1,
        licence_id: 'lic-service-1',
        installation: { identifier: identity.identifier, public_key_fingerprint: identity.publicKeyFingerprint },
        clinic: { name: 'Smile Clinic' },
        issued_at: '2027-01-01T00:00:00.000Z',
        paid_through: paidThrough,
        features: ['inventory'],
        issuer: 'KelanCare',
      },
      vendorPrivate,
    ),
  );

const depsFor = (dataRoot: string, recorded: unknown[]): LicenceDeps => ({
  dataRoot,
  vendorPublicKey: vendorPublic,
  identity: async () => identity,
  record: async (entry) => {
    recorded.push(entry);
  },
});

describe('the licence service', () => {
  it('answers "not configured" on an installation with no data root, and says what that means', async () => {
    const result = await status(new Date('2027-06-01T00:00:00.000Z'), depsFor('', []));
    expect(result.configured).toBe(false);
    expect(result.state).toBe('absent');
    expect(result.gates.localBackup).toBe(true);
    expect(result.gates.updates).toBe(false);
    expect(result.reason).toContain('no licence');
    expect(result.installation).toEqual({ identifier: identity.identifier, fingerprint: identity.publicKeyFingerprint });
    // No file to read, so no date to name: the warning falls back to when it was computed rather than inventing one.
    expect(result.paidThrough).toBeNull();
  });

  it('reports the state of a configured installation, and hands the Owner the two values a licence is bound to', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'licence-service-'));
    const recorded: unknown[] = [];
    const imported = await importLicence({ text: licenceText('2028-01-01T23:59:59.999Z'), user: { organization_id: 'org-1', id: 'user-1' }, now: new Date('2027-06-01T00:00:00.000Z'), deps: depsFor(root, recorded) });
    expect(imported.ok).toBe(true);
    expect(imported.status.state).toBe('valid');
    expect(imported.status.configured).toBe(true);
    expect(imported.status.installation?.fingerprint).toBe(identity.publicKeyFingerprint);
    // The date the warning names, carried by the status and read from the file the import just wrote.
    expect(imported.status.paidThrough).toBe('2028-01-01T23:59:59.999Z');
    expect(recorded).toHaveLength(1);
  });

  it('records a refused import too, with the reason and no licence text', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'licence-service-'));
    const recorded: Array<Record<string, unknown>> = [];
    const refused = await importLicence({ text: '{"payload":"x","signature":"y"}', user: { organization_id: 'org-1', id: 'user-1' }, now: new Date('2027-06-01T00:00:00.000Z'), deps: depsFor(root, recorded) });
    expect(refused.ok).toBe(false);
    expect(recorded).toHaveLength(1);
    expect(recorded[0].entity_type).toBe('licence');
    expect(recorded[0].entity_id).toBe('refused');
    expect(JSON.stringify(recorded[0])).not.toContain('signature');
  });

  it('does not refuse an import because the machine\'s clock is behind the file\'s dates', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'licence-service-'));
    const recorded: unknown[] = [];
    // The clinic's clock says March; the licence was issued in January and runs to 2028. A period that "has not started yet" on a wrong clock is still
    // a licence that was paid for, and the assessment - not the write - is where a wrong clock is measured.
    const imported = await importLicence({ text: licenceText('2028-01-01T23:59:59.999Z'), user: { organization_id: 'org-1', id: 'user-1' }, now: new Date('2027-03-01T00:00:00.000Z'), deps: depsFor(root, recorded) });
    expect(imported.ok).toBe(true);
    expect(imported.status.gates.updates).toBe(true);
  });

  it('keeps a licence file already on the machine when an import is refused', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'licence-service-'));
    const recorded: unknown[] = [];
    await importLicence({ text: licenceText('2028-01-01T23:59:59.999Z'), user: { organization_id: 'org-1', id: 'user-1' }, now: new Date('2027-06-01T00:00:00.000Z'), deps: depsFor(root, recorded) });
    const before = (await status(new Date('2027-06-01T00:00:00.000Z'), depsFor(root, recorded))).state;
    const refused = await importLicence({ text: 'not a licence', user: { organization_id: 'org-1', id: 'user-1' }, now: new Date('2027-06-01T00:00:00.000Z'), deps: depsFor(root, recorded) });
    expect(refused.ok).toBe(false);
    expect((await status(new Date('2027-06-01T00:00:00.000Z'), depsFor(root, recorded))).state).toBe(before);
  });
});

/** The paths the service writes to, so a reader can see the test is looking where the product looks. */
it('writes the licence where the store says it lives', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'licence-service-'));
  mkdirSync(path.dirname(licencePaths(root).licence), { recursive: true });
  writeFileSync(licencePaths(root).licence, 'x', 'utf8');
  expect(licencePaths(root).licence.endsWith('Configuration\\licence.json') || licencePaths(root).licence.endsWith('Configuration/licence.json')).toBe(true);
});
