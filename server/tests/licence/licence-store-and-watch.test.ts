import { generateKeyPairSync } from 'crypto';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

import { publicKeyFingerprint, type LicencePayload, type LocalIdentity } from '../../src/shared/licence/licence.rules';
import { issue } from '../../src/shared/licence/licence.verify';
import { evaluate, importLicence, licencePaths, readLastSeen, readLicenceFile, recordSeen } from '../../src/shared/licence/licence.store';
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

  it('imports a licence for this installation, and refuses one that does not prove, does not bind, or names another machine', () => {
    const root = dataRoot();
    const renewed = importLicence({ dataRoot: root, identity, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z'), text: JSON.stringify(issue(payloadFor(), vendorPrivate)) });
    expect(renewed.ok).toBe(true);
    expect(readFileSync(licencePaths(root).licence, 'utf8')).toContain('"payload"');

    const refused = importLicence({ dataRoot: root, identity, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z'), text: 'not a licence' });
    expect(refused.ok).toBe(false);

    // A licence sold to another clinic: refused at the import, with its own sentence. It used to be accepted and only refused at the next assessment,
    // which told the Owner the import had worked and then closed the gates - the two facts arriving in the worst order.
    const otherIdentity: LocalIdentity = { identifier: 'd'.repeat(32), publicKeyFingerprint: identity.publicKeyFingerprint };
    const otherInstallation = importLicence({ dataRoot: root, identity: otherIdentity, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z'), text: JSON.stringify(issue(payloadFor(), vendorPrivate)) });
    expect(otherInstallation.ok).toBe(false);
    if (!otherInstallation.ok) expect(otherInstallation.refusal).toContain('different installation');
    // And the licence that was already on the machine is untouched by the refused import.
    expect(evaluate({ dataRoot: root, identity, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z') }).state).toBe('valid');

    const noIdentity = importLicence({ dataRoot: root, identity: null, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z'), text: JSON.stringify(issue(payloadFor(), vendorPrivate)) });
    expect(noIdentity.ok).toBe(false);
    if (!noIdentity.ok) expect(noIdentity.refusal).toContain('no identity');
  });

  it('says the licence file could not be read when it is a permission, not that it is not JSON', () => {
    const root = dataRoot();
    const denied = () => {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    };
    // The read is injected so the branch is provable where the test user is refused nothing - the same reason the identity code injects `probe`.
    expect(readLicenceFile(root, denied)).toEqual({ present: true, text: null, unreadable: 'EACCES' });
    const assessment = evaluate({ dataRoot: root, identity, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z'), read: denied });
    expect(assessment.state).toBe('tampered');
    expect(assessment.reason).toContain('could not be read');
    expect(assessment.reason).toContain('permission');
    // The sentence a person acts on: a grant, not a re-download.
    expect(assessment.reason).not.toContain('not JSON');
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

  it('warns again after a renewal, because a new licence id clears what the old period was told', () => {
    const root = dataRoot();
    write(root, payloadFor());
    expect(runOnce(root, '2027-12-05T00:00:00.000Z').seen).toEqual(['advance:27']);
    // The same licence imported again is the same period: the Owner was told once and is not told twice.
    const same = importLicence({ dataRoot: root, identity, vendorPublicKey: vendorPublic, now: new Date('2027-12-05T01:00:00.000Z'), text: JSON.stringify(issue(payloadFor(), vendorPrivate)) });
    expect(same.ok).toBe(true);
    expect(runOnce(root, '2027-12-05T02:00:00.000Z').seen).toEqual([]);
    // A renewal, arriving the way a renewal arrives: a new licence, a new id, a later period. The record of the first period must not swallow it, or the
    // clinic would meet the end of every later period in silence.
    const renewed = importLicence({ dataRoot: root, identity, vendorPublicKey: vendorPublic, now: new Date('2028-12-01T00:00:00.000Z'), text: JSON.stringify(issue(payloadFor({ licence_id: 'lic-2029-0001', paid_through: '2029-01-01T00:00:00.000Z' }), vendorPrivate)) });
    expect(renewed.ok).toBe(true);
    expect(runOnce(root, '2028-12-05T00:00:00.000Z').seen).toEqual(['advance:27']);
    expect(runOnce(root, '2028-12-06T00:00:00.000Z').seen).toEqual([]);
  });

  it('warns again when the clinic renews during the window, because the notice given in the old period must not swallow the new one', () => {
    const root = dataRoot();
    write(root, payloadFor());
    // The ordinary renewal: the thirty-day notice is what tells a clinic to renew, so the renewal arrives while that period is still running. The
    // licence on the machine is the old payload and it proves, so the id is the only thing that can say this is a new period.
    expect(runOnce(root, '2027-12-05T00:00:00.000Z').seen).toEqual(['advance:27']);
    const renewed = importLicence({ dataRoot: root, identity, vendorPublicKey: vendorPublic, now: new Date('2027-12-05T00:00:00.000Z'), text: JSON.stringify(issue(payloadFor({ licence_id: 'lic-2029-0001', paid_through: '2029-01-01T00:00:00.000Z' }), vendorPrivate)) });
    expect(renewed.ok).toBe(true);
    expect(runOnce(root, '2028-12-05T00:00:00.000Z').seen).toEqual(['advance:27']);
    expect(runOnce(root, '2028-12-06T00:00:00.000Z').seen).toEqual([]);
  });

  it('never calls a licence valid when this machine cannot prove it is its own', () => {
    const root = dataRoot();
    write(root, payloadFor());
    // The import refuses this case; the assessment has to agree with it, or a machine with no identity would be shown a licence it cannot use.
    const assessment = evaluate({ dataRoot: root, identity: null, vendorPublicKey: vendorPublic, now: new Date('2027-06-01T00:00:00.000Z') });
    expect(assessment.state).toBe('unbound');
    expect(assessment.state).not.toBe('valid');
    expect(assessment.gates.updates).toBe(false);
    expect(assessment.gates.localBackup).toBe(true);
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
