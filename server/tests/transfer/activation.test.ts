import { activationRefusal, downtimeSeconds, type ActivationTransfer, type ActivationEvidence } from '../../src/shared/installation-transfer/activation';

/**
 * T132 (079 WP-04), slice 3: activation requires evidence, and which evidence it needs is decided by a fact.
 *
 * Two things both legitimately make a machine live: a restore onto the computer the clinic came from (nothing moved, no transfer exists) and
 * a move to a replacement (a transfer is required). The fact that tells them apart is whether this machine holds the key for the identity the
 * restored data carries - not a flag, because a flag can be left out, and a gate a caller skips by omission is not a gate.
 */

const IDENTITY = 'identity-of-this-clinic';
const ELSEWHERE = 'identity-of-another-clinic';

const completed = (overrides: Partial<ActivationTransfer> = {}): ActivationTransfer => ({
  id: 'transfer-1',
  fromInstallation: IDENTITY,
  toInstallation: 'this-computer',
  state: 'completed',
  fenceClosedAt: new Date('2026-12-29T12:00:00Z'),
  backupAgeSeconds: 14_400,
  ...overrides,
});

const evidence = (overrides: Partial<ActivationEvidence> = {}): ActivationEvidence => ({
  identity: IDENTITY,
  sameHost: false,
  transfer: completed(),
  transferId: 'transfer-1',
  ...overrides,
});

describe('the data decides which path this is', () => {
  it('lets a same-host restore through with no transfer and no downtime', () => {
    // The machine holds the key for the identity in its own data: nothing moved, so there is no transfer to cite and no outage to measure.
    expect(activationRefusal(evidence({ sameHost: true, transfer: null, transferId: null }))).toBeNull();
  });

  it('refuses a move with no transfer, and says the data belongs to another computer', () => {
    const refusal = activationRefusal(evidence({ sameHost: false, transfer: null, transferId: null }));
    expect(refusal).toContain(`belongs to installation ${IDENTITY}`);
    expect(refusal).toContain('needs a transfer record');
  });

  it('refuses when the key was not offered, rather than guessing which path it is', () => {
    const refusal = activationRefusal(evidence({ sameHost: null, transfer: null, transferId: null }));
    expect(refusal).toContain('cannot tell a restore from a move');
    expect(refusal).toContain('installation key file');
  });

  it('refuses data that carries no identity at all, with its own sentence', () => {
    const refusal = activationRefusal(evidence({ identity: null, sameHost: null, transfer: null, transferId: null }));
    expect(refusal).toContain('carries no installation identity');
    expect(refusal).not.toContain('needs a transfer record');
  });
});

describe('a move cites a completed transfer naming this computer', () => {
  it('lets a completed transfer that names this installation through', () => {
    expect(activationRefusal(evidence())).toBeNull();
  });

  it('names the state it found, because the three need three different actions', () => {
    expect(activationRefusal(evidence({ transfer: completed({ state: 'requested' }) }))).toContain('is still requested');
    expect(activationRefusal(evidence({ transfer: completed({ state: 'approved' }) }))).toContain('has not been promoted');
    expect(activationRefusal(evidence({ transfer: completed({ state: 'abandoned' }) }))).toContain('was abandoned');
  });

  it('names the wrong move before it names an unapproved transfer', () => {
    // Approving a transfer of some other clinic changes nothing here, so the record being the wrong move is the operator's problem first.
    const refusal = activationRefusal(evidence({ transfer: completed({ state: 'requested', fromInstallation: ELSEWHERE }) }));
    expect(refusal).toContain('does not describe this move');
    expect(refusal).not.toContain('is still requested');
  });

  it('refuses a completed move with no observed isolation, and says the evidence is what is missing', () => {
    const refusal = activationRefusal(evidence({ transfer: completed({ fenceClosedAt: null }) }));
    expect(refusal).toContain('no moment at which the old computer was isolated');
    expect(refusal).toContain('attestation');
  });

  it('lets an attested move through, and the attestation is not a fence', () => {
    const attested = completed({
      fenceClosedAt: null,
      isolationAttestedAt: new Date('2026-12-29T12:05:00Z'),
      isolationAttestedBy: 'operator@activation.test',
    });
    expect(activationRefusal(evidence({ transfer: attested }))).toBeNull();
    expect(attested.fenceClosedAt).toBeNull();
  });

  it('does not accept a blank attester as evidence', () => {
    const blank = completed({
      fenceClosedAt: null,
      isolationAttestedAt: new Date('2026-12-29T12:05:00Z'),
      isolationAttestedBy: '   ',
    });
    expect(activationRefusal(evidence({ transfer: blank }))).toContain('no moment at which the old computer was isolated');
  });
});

describe('the two promises are two numbers', () => {
  it('measures the downtime from the fence closing to the activation', () => {
    expect(downtimeSeconds(new Date('2026-12-29T12:00:00Z'), new Date('2026-12-29T12:01:00Z'))).toBe(60);
  });

  it('is the outage and the backup age, and they are not the same number', () => {
    const fenceClosedAt = new Date('2026-12-29T11:59:00Z');
    const activatedAt = new Date('2026-12-29T12:00:00Z');
    const transfer = completed({ fenceClosedAt, backupAgeSeconds: 4 * 60 * 60 });

    const downtime = downtimeSeconds(fenceClosedAt, activatedAt);

    expect(downtime).toBeGreaterThanOrEqual(55);
    expect(downtime).toBeLessThanOrEqual(65);
    expect(transfer.backupAgeSeconds).toBeGreaterThanOrEqual(14_000);
    expect(transfer.backupAgeSeconds).toBeLessThanOrEqual(14_800);
    expect(downtime).not.toBe(transfer.backupAgeSeconds);
  });

  it('never reports a negative outage when the clock moved backwards', () => {
    expect(downtimeSeconds(new Date('2026-12-29T12:00:00Z'), new Date('2026-12-29T11:59:00Z'))).toBe(0);
  });
});
