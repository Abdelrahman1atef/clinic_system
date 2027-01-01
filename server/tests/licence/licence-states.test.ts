import { generateKeyPairSync } from 'crypto';

import {
  FINAL_WARNING_DAYS,
  WARNING_DAYS,
  assess,
  bindsTo,
  canonicalPayload,
  gatesFor,
  publicKeyFingerprint,
  type LicencePayload,
  type LocalIdentity,
} from '../../src/shared/licence/licence.rules';
import { issue, prove, readAndProve, readEnvelope } from '../../src/shared/licence/licence.verify';

/**
 * The six states, the two warnings, the three gates and the one thing that is never gated.
 *
 * Written against the rule the user set on 1 January 2027, and the case that matters most is the last describe block: **local backup runs with no
 * licence at all**. Everything else in this file is about a clinic being told the truth; that one is about a clinic keeping its data.
 */

const vendor = generateKeyPairSync('ed25519');
const vendorPublic = vendor.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const vendorPrivate = vendor.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const installation = generateKeyPairSync('ed25519');
const installationPublic = installation.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const identity: LocalIdentity = { identifier: 'a'.repeat(32), publicKeyFingerprint: publicKeyFingerprint(installationPublic) };

const payloadFor = (overrides: Partial<LicencePayload> = {}): LicencePayload => ({
  schema: 1,
  licence_id: 'lic-2027-0001',
  installation: { identifier: identity.identifier, public_key_fingerprint: identity.publicKeyFingerprint },
  clinic: { name: 'Smile Clinic' },
  issued_at: '2027-01-01T00:00:00.000Z',
  paid_through: '2028-01-01T00:00:00.000Z',
  features: ['inventory', 'accounting'],
  issuer: 'KelanCare',
  ...overrides,
});

const DAY = 24 * 60 * 60 * 1000;
const at = (iso: string) => new Date(iso);

describe('a licence file', () => {
  it('round-trips through issue and prove, and the payload it returns is the one that was signed', () => {
    const payload = payloadFor();
    const proven = prove(issue(payload, vendorPrivate), vendorPublic);
    expect(proven.verified).toBe(true);
    if (proven.verified) expect(proven.payload).toEqual(payload);
  });

  it('is refused when one field is edited, and the refusal says the file was edited rather than that the period ended', () => {
    const envelope = issue(payloadFor(), vendorPrivate);
    const tampered = JSON.parse(Buffer.from(envelope.payload, 'base64').toString('utf8')) as LicencePayload;
    tampered.paid_through = '2099-01-01T00:00:00.000Z';
    const forged = { payload: Buffer.from(JSON.stringify(tampered), 'utf8').toString('base64'), signature: envelope.signature };
    const proven = prove(forged, vendorPublic);
    expect(proven.verified).toBe(false);
    if (!proven.verified) expect(proven.refusal).toContain('signature does not match');
  });

  it('is refused when it was signed by a key that is not the vendor\'s', () => {
    const other = generateKeyPairSync('ed25519');
    const otherPrivate = other.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    expect(prove(issue(payloadFor(), otherPrivate), vendorPublic).verified).toBe(false);
  });

  it('is refused as a file when it is not JSON at all - the saved-web-page case', () => {
    const read = readEnvelope('<!doctype html><html><body>Not found</body></html>');
    expect('refusal' in read && read.refusal).toContain('not JSON');
    expect(readAndProve('', vendorPublic).verified).toBe(false);
  });

  it('fingerprints the key rather than the text it was written in, so a re-encoded key is still the same installation', () => {
    const pem = installationPublic;
    const crlf = pem.replace(/\n/g, '\r\n');
    const rewrapped = pem.trim() + '\n\n';
    expect(publicKeyFingerprint(crlf)).toBe(publicKeyFingerprint(pem));
    expect(publicKeyFingerprint(rewrapped)).toBe(publicKeyFingerprint(pem));

    const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
    expect(publicKeyFingerprint(other)).not.toBe(publicKeyFingerprint(pem));

    // A key that is not a key has no DER to hash, and its value must not be able to collide with a real key's fingerprint.
    const broken = publicKeyFingerprint('not a public key');
    expect(broken).toMatch(/^[0-9a-f]{64}$/);
    expect(broken).not.toBe(publicKeyFingerprint(pem));
  });

  it('canonicalises to the same bytes whatever order the keys were written in', () => {
    const one = { b: 1, a: { d: [2, 1], c: 'x' } };
    const two = { a: { c: 'x', d: [2, 1] }, b: 1 };
    expect(canonicalPayload(one)).toBe(canonicalPayload(two));
  });
});

describe('the binding', () => {
  it('holds for the installation the licence names, and fails for one that installed separately', () => {
    const payload = payloadFor();
    expect(bindsTo(payload, identity)).toBe(true);
    expect(bindsTo(payload, { identifier: 'b'.repeat(32), publicKeyFingerprint: identity.publicKeyFingerprint })).toBe(false);
    expect(bindsTo(payload, { identifier: identity.identifier, publicKeyFingerprint: 'f'.repeat(64) })).toBe(false);
  });

  it('is `unbound`, never `valid`, when the licence is genuine but this machine has no identity to bind it to', () => {
    // The hole the reviewer found: a verified licence naming another clinic's installation, on a machine whose identity row is missing (a dump
    // restored without it). The first draft skipped the binding for a null identity and this came out `valid`.
    const assessment = assess({
      present: true,
      payload: payloadFor(),
      verified: true,
      now: at('2027-06-01T00:00:00.000Z'),
      lastSeen: null,
      identity: null,
    });
    expect(assessment.state).toBe('unbound');
    expect(assessment.gates).toEqual({ clinicalUse: true, localBackup: true, updates: false, cloudBackup: false, newFeatures: false });
    expect(assessment.reason).toContain('no identity');
    expect(assessment.reason).toContain('identity.key');
  });

  it('is `tampered`, not `lapsed`, when a licence carried to another clinic names an installation that machine does not have', () => {
    const assessment = assess({
      present: true,
      payload: payloadFor(),
      verified: true,
      now: at('2027-06-01T00:00:00.000Z'),
      lastSeen: null,
      identity: { identifier: 'b'.repeat(32), publicKeyFingerprint: identity.publicKeyFingerprint },
    });
    expect(assessment.state).toBe('tampered');
    expect(assessment.reason).toContain('different installation');
    expect(assessment.gates.updates).toBe(false);
    expect(assessment.gates.clinicalUse).toBe(true);
  });
});

describe('the states', () => {
  const run = (now: string, overrides: Partial<Parameters<typeof assess>[0]> = {}) =>
    assess({
      present: true,
      payload: payloadFor(),
      verified: true,
      now: at(now),
      lastSeen: null,
      identity,
      ...overrides,
    });

  it('is absent with no file, and says what still works', () => {
    const assessment = assess({ present: false, payload: null, verified: false, now: at('2027-06-01T00:00:00.000Z'), lastSeen: null, identity });
    expect(assessment.state).toBe('absent');
    expect(assessment.gates).toEqual({ clinicalUse: true, localBackup: true, updates: false, cloudBackup: false, newFeatures: false });
    expect(assessment.reason).toContain('local backup work');
  });

  it('is valid well before the end, with every gate open', () => {
    const assessment = run('2027-06-01T00:00:00.000Z');
    expect(assessment.state).toBe('valid');
    expect(assessment.warning).toBe('none');
    expect(assessment.gates).toEqual({ clinicalUse: true, localBackup: true, updates: true, cloudBackup: true, newFeatures: true });
  });

  it(`warns ${WARNING_DAYS} days before the end, and again ${FINAL_WARNING_DAYS} days before, with nothing closed by the warning itself`, () => {
    const advance = run(new Date(Date.parse('2028-01-01T00:00:00.000Z') - WARNING_DAYS * DAY + 1000).toISOString());
    expect(advance.state).toBe('warning');
    expect(advance.warning).toBe('advance');
    expect(advance.daysRemaining).toBe(WARNING_DAYS);
    expect(advance.gates.updates).toBe(true);

    const final = run(new Date(Date.parse('2028-01-01T00:00:00.000Z') - FINAL_WARNING_DAYS * DAY + 1000).toISOString());
    expect(final.state).toBe('warning');
    expect(final.warning).toBe('final');
    expect(final.gates.cloudBackup).toBe(true);
  });

  it('is lapsed the moment the period ends, with clinical use and local backup still open', () => {
    const assessment = run('2028-01-01T00:00:00.000Z');
    expect(assessment.state).toBe('lapsed');
    expect(assessment.gates).toEqual({ clinicalUse: true, localBackup: true, updates: false, cloudBackup: false, newFeatures: false });
    expect(assessment.reason).toContain('resume when a renewed licence is imported');
  });

  it('is tampered when the file is present but unproven, and never worse than lapsed', () => {
    const assessment = assess({
      present: true,
      payload: null,
      verified: false,
      refusal: 'the licence signature does not match its contents.',
      now: at('2027-06-01T00:00:00.000Z'),
      lastSeen: null,
      identity,
    });
    expect(assessment.state).toBe('tampered');
    expect(assessment.gates).toEqual(gatesFor('lapsed'));
    expect(assessment.gates.clinicalUse).toBe(true);
  });

  it('measures a wound-back clock at the last time the installation saw, and says so', () => {
    const assessment = run('2027-03-01T00:00:00.000Z', { lastSeen: at('2027-06-01T00:00:00.000Z') });
    expect(assessment.state).toBe('clock-backwards');
    expect(assessment.evaluatedAt).toBe('2027-06-01T00:00:00.000Z');
    expect(assessment.gates.updates).toBe(true);
    expect(assessment.reason).toContain('behind the last time');
  });

  it('does not let a wound-back clock rescue a period that has already ended', () => {
    // Last seen after the end date, then the clock wound back to before it: the licence is still over, because the later time is the one that counts.
    const assessment = run('2027-03-01T00:00:00.000Z', { lastSeen: at('2028-02-01T00:00:00.000Z') });
    expect(assessment.state).toBe('lapsed');
    expect(assessment.gates.updates).toBe(false);
    expect(assessment.gates.clinicalUse).toBe(true);
  });

  it('tolerates a clock that is merely a few minutes behind', () => {
    const assessment = run('2027-06-01T00:05:00.000Z', { lastSeen: at('2027-06-01T00:10:00.000Z') });
    expect(assessment.state).toBe('valid');
  });
});

describe('what no state closes', () => {
  const everyState = ['absent', 'valid', 'warning', 'lapsed', 'tampered', 'unbound', 'clock-backwards'] as const;

  it.each(everyState)('leaves clinical use and local backup open in the %s state', (state) => {
    const gates = gatesFor(state);
    expect(gates.clinicalUse).toBe(true);
    expect(gates.localBackup).toBe(true);
  });

  it('closes the three gates in every state whose paid period is not running', () => {
    for (const state of ['absent', 'lapsed', 'tampered', 'unbound'] as const) {
      expect(gatesFor(state)).toEqual({ clinicalUse: true, localBackup: true, updates: false, cloudBackup: false, newFeatures: false });
    }
  });
});
