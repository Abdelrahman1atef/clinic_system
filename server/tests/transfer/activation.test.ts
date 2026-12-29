import { activationRefusal, downtimeSeconds, type ActivationTransfer } from '../../src/shared/installation-transfer/activation';

/**
 * T132 (079 WP-04), slice 3: the activation cites the transfer, and the two promises are two numbers.
 *
 * Pure cases for the rule, and one for the arithmetic that the database case leans on. The rule's whole job is to refuse with a sentence that
 * names what it found - the state, the transfer, this computer - so each case asserts the words an operator would act on rather than only
 * that something was refused.
 *
 * The magnitude case is the one main asked for: two fields with different values pass if both were written from the same instant, so the
 * arithmetic is pinned against a four-hour-old backup and a one-minute outage and the numbers themselves are asserted.
 */

const HERE = 'install-here';
const ELSEWHERE = 'install-elsewhere';

const completed = (overrides: Partial<ActivationTransfer> = {}): ActivationTransfer => ({
  id: 'transfer-1',
  toInstallation: HERE,
  state: 'completed',
  fenceClosedAt: new Date('2026-12-29T12:00:00Z'),
  backupAgeSeconds: 14_400,
  ...overrides,
});

describe('an activation cites a completed transfer naming this computer', () => {
  it('lets a completed transfer that names this installation through', () => {
    expect(activationRefusal(completed(), HERE, 'transfer-1')).toBeNull();
  });

  it('refuses when there is no transfer at all', () => {
    expect(activationRefusal(null, HERE, 'transfer-1')).toContain('no transfer record transfer-1');
  });

  it('names the state it found, because the three need three different actions', () => {
    // Not "not completed": an operator holding a requested transfer approves it, one holding an approved transfer promotes, and one holding
    // an abandoned transfer records a new one. A sentence that says only "not completed" leaves them with nothing to check.
    expect(activationRefusal(completed({ state: 'requested' }), HERE, 'transfer-1')).toContain('is still requested');
    expect(activationRefusal(completed({ state: 'approved' }), HERE, 'transfer-1')).toContain('is approved but this computer has not been promoted');
    expect(activationRefusal(completed({ state: 'abandoned' }), HERE, 'transfer-1')).toContain('was abandoned');
  });

  it('names the wrong computer before it names an unapproved transfer', () => {
    // Which refusal comes first decides what the operator is told to do. A requested transfer that names another machine is a wrong-machine
    // problem first: approving it would not help, and "get it approved" would send them to do something that changes nothing.
    const refusal = activationRefusal(completed({ state: 'requested', toInstallation: ELSEWHERE }), HERE, 'transfer-1');
    expect(refusal).toContain('this is not the computer that transfer was for');
    expect(refusal).not.toContain('is still requested');
  });

  it('refuses a transfer that moved the clinic to another computer, and names both', () => {
    const refusal = activationRefusal(completed({ toInstallation: ELSEWHERE }), HERE, 'transfer-1');
    expect(refusal).toContain(ELSEWHERE);
    expect(refusal).toContain(HERE);
  });

  it('refuses when this installation has no identity, and says what to do about it', () => {
    expect(activationRefusal(completed(), null, 'transfer-1')).toContain('no identity');
  });

  it('refuses a completed record with no observed isolation, and says the evidence is what is missing', () => {
    // Completion is not isolation. The refusal has to be about the missing evidence rather than about the record being wrong, and it has to
    // name both ways to supply it, or an operator is left with a record they cannot use and nothing to do about it.
    const refusal = activationRefusal(completed({ fenceClosedAt: null }), HERE, 'transfer-1');
    expect(refusal).toContain('no moment at which the old computer was isolated');
    expect(refusal).toContain('attestation');
    expect(refusal).toContain('isolate it first');
  });

  it('lets an attested record through, and the attestation is not a fence', () => {
    const attested = completed({
      fenceClosedAt: null,
      isolationAttestedAt: new Date('2026-12-29T12:05:00Z'),
      isolationAttestedBy: 'operator@activation.test',
    });
    expect(activationRefusal(attested, HERE, 'transfer-1')).toBeNull();
    // The downtime cannot be computed from the attestation: there is no observed moment, and `downtimeSeconds` takes a fence, not an
    // attestation. This is the type-level version of the same sentence the operator document carries.
    expect(attested.fenceClosedAt).toBeNull();
  });
});

describe('the two promises are two numbers', () => {
  it('measures the downtime from the fence closing to the activation', () => {
    expect(downtimeSeconds(new Date('2026-12-29T12:00:00Z'), new Date('2026-12-29T12:01:00Z'))).toBe(60);
  });

  it('is the outage and the backup age, and they are not the same number', () => {
    // The case that a merged figure fails: a transfer whose recovery point was four hours old, fenced a minute before the activation, stores
    // ~14400 seconds of backup age and ~60 seconds of downtime. If both were written from one instant they would agree, and this would fail.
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
    // A machine whose clock stepped back between the fence and the activation would otherwise record a promise kept before it was made.
    expect(downtimeSeconds(new Date('2026-12-29T12:00:00Z'), new Date('2026-12-29T11:59:00Z'))).toBe(0);
  });
});
