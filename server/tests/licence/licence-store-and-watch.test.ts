import { generateKeyPairSync } from 'crypto';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

import { publicKeyFingerprint, type LicencePayload, type LocalIdentity } from '../../src/shared/licence/licence.rules';
import { issue } from '../../src/shared/licence/licence.verify';
import { evaluate, importLicence, licencePaths, readLastSeen, recordSeen } from '../../src/shared/licence/licence.store';
import { startLicenceWatch } from '../../src/shared/licence/licence.watch';

/**
 * The file on the disk, the clock it is measured against, and the warning that is given once.
 *
 * The case that carries the rule is the first one in the second block: a machine with no licence file at all still evaluates, still records its
 * clock, and still leaves local backup open. Nothing in this file can stop a clinic backing up its own data.
 */

const vendor = generateKeyPairSync('ed25519');
const vendorPublic = vendor.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const vendorPrivate = vendor.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const installation = generateKeyPairSync('ed25519');
const installationPublic = installation.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const identity: LocalIdentity = { identifier: 'c'.repeat(32), publicKeyFingerprint: publicKeyFingerprint(installationPublic) };

const payloadFor = (overrides: Partial<LicencePayload> = {}): LicencePayload => ({
  schema: 1,
  licence_id: 'lic-2027-0002',
  installation: { identifier: identity.identifier, public_key_fingerprint: identity.publicKeyFingerprint },
  clinic: { name: 'Smile Clinic' },
  issued_at: '2027-01-01T00:00:00.000Z',
  paid_through: '2028-01-01T00:00:00.000Z',
  features: ['inventory'],
  issuer: 'KelanCare',
  ...overrides,
});

const dataRoot = () => mkdtempSync(path.join(tmpdir(), 'licence-'));
const write = (root: string, payload: LicencePayload) => {
  mkdirSync(path.dirname(licencePaths(root).licence), { recursive: true });
  writeFileSync(licencePaths(root).licence, JSON.stringify(issue(payload, vendorPrivate)), 'utf8');
};

describe('the licence file on the disk', () => {
  it('evaluates a machine with no file at all, and leaves local backup open', () => {
    const root = dataRoot();
    const assessment = evaluate({ dataRoot: root, identity, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z') });
    expect(assessment.state).toBe('absent');
    expect(assessment.gates.localBackup).toBe(true);
    expect(assessment.gates.clinicalUse).toBe(true);
    expect(assessment.gates.updates).toBe(false);
  });

  it('reads an imported licence and reports the period it covers', () => {
    const root = dataRoot();
    write(root, payloadFor());
    const assessment = evaluate({ dataRoot: root, identity, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z') });
    expect(assessment.state).toBe('valid');
    expect(assessment.daysRemaining).toBe(214);
  });

  it('calls a corrupt file tampered rather than absent, so the Owner is told the file is wrong', () => {
    const root = dataRoot();
    mkdirSync(path.dirname(licencePaths(root).licence), { recursive: true });
    writeFileSync(licencePaths(root).licence, '{ half a download', 'utf8');
    const assessment = evaluate({ dataRoot: root, identity, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z') });
    expect(assessment.state).toBe('tampered');
    expect(assessment.reason).toContain('not JSON');
  });

  it('imports a renewed licence and refuses one that does not prove or does not bind', () => {
    const root = dataRoot();
    const renewed = importLicence({ dataRoot: root, identity, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z'), text: JSON.stringify(issue(payloadFor(), vendorPrivate)) });
    expect(renewed.ok).toBe(true);
    expect(readFileSync(licencePaths(root).licence, 'utf8')).toContain('"payload"');

    const refused = importLicence({ dataRoot: root, identity, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z'), text: 'not a licence' });
    expect(refused.ok).toBe(false);

    const otherInstallation = importLicence({
      dataRoot: root,
      identity: { identifier: 'd'.repeat(32), publicKeyFingerprint: identity.publicKeyFingerprint },
      vendorPublicKey: vendorPublic,
      now: new Date('2027-06-01T00:00:00.000Z'),
      text: JSON.stringify(issue(payloadFor(), vendorPrivate)),
    });
    // The import itself is a file write; the binding is what the next evaluation refuses, so the state has to be read back rather than assumed.
    expect(otherInstallation.ok).toBe(true);
    expect(evaluate({ dataRoot: root, identity: { identifier: 'd'.repeat(32), publicKeyFingerprint: identity.publicKeyFingerprint }, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z') }).state).toBe('tampered');
  });

  it('keeps the latest moment it has seen, and never moves backwards', () => {
    const root = dataRoot();
    recordSeen(root, new Date('2027-06-01T00:00:00.000Z'));
    recordSeen(root, new Date('2027-05-01T00:00:00.000Z'));
    expect(readLastSeen(root)?.toISOString()).toBe('2027-06-01T00:00:00.000Z');
  });
});

describe('the watch', () => {
  const runOnce = (root: string, now: string, warnings: string[] = [], schedule?: (run: () => void, every: number) => () => void) => {
    const seen: string[] = [];
    const watch = startLicenceWatch({
      dataRoot: root,
      identity,
      vendorPublicKey: vendorPublic,
      now: () => new Date(now),
      onAssessment: () => undefined,
      onWarning: (assessment, warning) => seen.push(`${warning}:${assessment.daysRemaining}`),
      schedule: schedule ?? (() => () => undefined),
    });
    watch.stop();
    return { seen, assessment: watch.current() };
  };

  it('records the clock and answers on the first look, before any timer fires', () => {
    const root = dataRoot();
    write(root, payloadFor());
    const { assessment } = runOnce(root, '2027-06-01T00:00:00.000Z');
    expect(assessment?.state).toBe('valid');
    expect(readLastSeen(root)?.toISOString()).toBe('2027-06-01T00:00:00.000Z');
  });

  it('gives the 30-day warning once, and the 7-day warning as its own notice', () => {
    const root = dataRoot();
    write(root, payloadFor());
    expect(runOnce(root, '2027-12-05T00:00:00.000Z').seen).toEqual(['advance:27']);
    expect(runOnce(root, '2027-12-06T00:00:00.000Z').seen).toEqual([]);
    expect(runOnce(root, '2027-12-26T00:00:00.000Z').seen).toEqual(['final:6']);
    expect(runOnce(root, '2027-12-27T00:00:00.000Z').seen).toEqual([]);
  });

  it('stops on request, and a stopped watch leaves the last answer readable', () => {
    const root = dataRoot();
    const watch = startLicenceWatch({
      dataRoot: root,
      identity,
      vendorPublicKey: vendorPublic,
      now: () => new Date('2027-06-01T00:00:00.000Z'),
      onAssessment: () => undefined,
      onWarning: () => undefined,
      schedule: () => () => undefined,
    });
    watch.stop();
    expect(watch.current()?.state).toBe('absent');
  });
});
