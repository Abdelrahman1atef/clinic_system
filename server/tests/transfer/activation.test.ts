import {
  activationEvidence,
  downtimeSeconds,
  keyStateFor,
  type ActivationEvidenceInput,
  type ActivationTransfer,
} from '../../src/shared/installation-transfer/activation';

/**
 * T132 (079 WP-04), slice 3: activation requires evidence, and which evidence it needs is decided by a fact.
 *
 * Two things both legitimately make a machine live: a restore onto the computer the clinic came from (nothing moved, no transfer exists) and a
 * move to a replacement (a transfer is required). The fact that tells them apart is whether this machine holds the key for the identity the
 * restored data carries - not a flag, because a flag can be left out, and a gate a caller skips by omission is not a gate.
 *
 * The path is decided once, by `activationEvidence`, and the repository validates, writes and reports from that one decision. These cases hold
 * the decision; `activation-state.test.ts` holds what the database does with it.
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

const evidence = (overrides: Partial<ActivationEvidenceInput> = {}): ActivationEvidenceInput => ({
  identity: IDENTITY,
  keyState: 'mismatch',
  keyFile: 'C:\\clinic\\keys\\identity.key',
  transfer: completed(),
  transferId: 'transfer-1',
  ...overrides,
});

const sentenceOf = (input: ActivationEvidenceInput): string => {
  const decision = activationEvidence(input);
  if (decision.kind !== 'refused') throw new Error(`expected a refusal, got ${decision.mode}`);
  return decision.sentence;
};

describe('the data decides which path this is', () => {
  it('lets a same-host restore through with no transfer and no downtime', () => {
    const decision = activationEvidence(evidence({ keyState: 'match', transfer: null, transferId: null }));
    expect(decision).toEqual({ kind: 'decided', mode: 'same-host', transferId: null, ignoredTransferId: null });
  });

  it('ignores a transfer cited on a same-host restore instead of writing a move that did not happen', () => {
    // An operator who passes --transfer out of habit, or a script that always does: the data already says nothing moved, so the cited transfer
    // is reported back as unused rather than turned into a downtime on a row that authorised a different move.
    const decision = activationEvidence(evidence({ keyState: 'match', transfer: completed(), transferId: 'transfer-1' }));
    expect(decision).toEqual({ kind: 'decided', mode: 'same-host', transferId: null, ignoredTransferId: 'transfer-1' });
  });

  it('refuses a move with no transfer, and says the data belongs to another computer', () => {
    const sentence = sentenceOf(evidence({ keyState: 'mismatch', transfer: null, transferId: null }));
    expect(sentence).toContain(`belongs to installation ${IDENTITY}`);
    expect(sentence).toContain('needs a transfer record');
  });

  it('refuses when the key was not offered, rather than guessing which path it is', () => {
    const sentence = sentenceOf(evidence({ keyState: 'not-offered', transfer: null, transferId: null }));
    expect(sentence).toContain('cannot tell a restore from a move');
    expect(sentence).toContain('installation key file');
  });

  it('refuses data that carries no identity at all, with its own sentence', () => {
    const sentence = sentenceOf(evidence({ identity: null, keyState: 'not-offered', transfer: null, transferId: null }));
    expect(sentence).toContain('carries no installation identity');
    expect(sentence).not.toContain('needs a transfer record');
  });
});

describe('a key file that cannot be used is not a verdict about whose data this is', () => {
  it('names the path that does not exist, and does not send the operator to record a transfer', () => {
    const sentence = sentenceOf(
      evidence({ keyState: 'missing', keyFile: 'C:\\clinic\\keys\\identity.key', transfer: null, transferId: null })
    );
    expect(sentence).toContain('C:\\clinic\\keys\\identity.key');
    expect(sentence).toContain('does not exist');
    expect(sentence).toContain('no transfer is needed');
    // The sentence this replaces: a typo in a path used to be reported as another computer's data.
    expect(sentence).not.toContain('which is another computer');
    expect(sentence).not.toContain('needs a transfer record');
  });

  it('names the reason a key could not be read, and does not pronounce on whose data it is', () => {
    const sentence = sentenceOf(
      evidence({ keyState: 'unreadable', keyError: 'error:1E08010C:DECODER routines::unsupported', transfer: null, transferId: null })
    );
    expect(sentence).toContain('could not be read as a key');
    expect(sentence).toContain('error:1E08010C');
    expect(sentence).not.toContain('which is another computer');
    expect(sentence).not.toContain('needs a transfer record');
  });

  it('gives the three unusable states three different sentences', () => {
    const notOffered = sentenceOf(evidence({ keyState: 'not-offered', transfer: null, transferId: null }));
    const missing = sentenceOf(evidence({ keyState: 'missing', transfer: null, transferId: null }));
    const unreadable = sentenceOf(evidence({ keyState: 'unreadable', keyError: 'bad header', transfer: null, transferId: null }));
    expect(new Set([notOffered, missing, unreadable]).size).toBe(3);
  });
});

describe('a move cites a completed transfer of that move', () => {
  it('lets a completed transfer that describes this move through', () => {
    expect(activationEvidence(evidence())).toEqual({ kind: 'decided', mode: 'move', transferId: 'transfer-1', ignoredTransferId: null });
  });

  it('names the state it found, because the three need three different actions', () => {
    expect(sentenceOf(evidence({ transfer: completed({ state: 'requested' }) }))).toContain('is still requested');
    expect(sentenceOf(evidence({ transfer: completed({ state: 'approved' }) }))).toContain('has not been promoted');
    expect(sentenceOf(evidence({ transfer: completed({ state: 'abandoned' }) }))).toContain('was abandoned');
  });

  it('names the wrong move before it names an unapproved transfer', () => {
    const sentence = sentenceOf(evidence({ transfer: completed({ state: 'requested', fromInstallation: ELSEWHERE }) }));
    expect(sentence).toContain('does not describe this move');
    expect(sentence).not.toContain('is still requested');
  });

  it('refuses a transfer that moves the clinic to the computer the data is already from', () => {
    // The one part of the destination the restored data can check. Without it, "a completed transfer" would be enough to put a second name on
    // the clinic's own machine.
    const sentence = sentenceOf(evidence({ transfer: completed({ toInstallation: IDENTITY }) }));
    expect(sentence).toContain(`already belongs to ${IDENTITY}`);
    expect(sentence).toContain('identity key file');
  });

  it('refuses a completed move with no observed isolation, and says the evidence is what is missing', () => {
    const sentence = sentenceOf(evidence({ transfer: completed({ fenceClosedAt: null }) }));
    expect(sentence).toContain('no moment at which the old computer was isolated');
    expect(sentence).toContain('attestation');
  });

  it('lets an attested move through, and the attestation is not a fence', () => {
    const attested = completed({
      fenceClosedAt: null,
      isolationAttestedAt: new Date('2026-12-29T12:05:00Z'),
      isolationAttestedBy: 'operator@activation.test',
    });
    expect(activationEvidence(evidence({ transfer: attested }))).toEqual({
      kind: 'decided',
      mode: 'move',
      transferId: 'transfer-1',
      ignoredTransferId: null,
    });
    expect(attested.fenceClosedAt).toBeNull();
  });

  it('does not accept a blank attester as evidence', () => {
    const blank = completed({
      fenceClosedAt: null,
      isolationAttestedAt: new Date('2026-12-29T12:05:00Z'),
      isolationAttestedBy: '   ',
    });
    expect(sentenceOf(evidence({ transfer: blank }))).toContain('no moment at which the old computer was isolated');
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

/**
 * #1138's Windows proof, 2026-12-30: the installer minted the key, the restore ran as an account the key's grant does not name, `existsSync` answered
 * false on a directory it could not traverse, and the refusal told the operator their machine had never been given a key. These cases hold the
 * distinction that failure needed: a key that is absent and a key that is there and unreadable are different states with different sentences, and the
 * second one names the account, because the fix is a grant.
 */
describe('the key file is there, absent, or there and unreadable', () => {
  const key = (overrides: Partial<Parameters<typeof keyStateFor>[0]> = {}) =>
    keyStateFor({
      hasIdentity: true,
      keyFile: 'C:\\ProgramData\\Kelancare\\keys\\identity.key',
      probe: () => 'present',
      readPublicKey: () => 'public-key-of-this-clinic',
      identityPublicKey: 'public-key-of-this-clinic',
      ...overrides,
    });

  it('is not-offered when the restored data carries no identity, or no key file was named', () => {
    expect(key({ hasIdentity: false }).state).toBe('not-offered');
    expect(key({ keyFile: undefined }).state).toBe('not-offered');
  });

  it('is missing when the probe says the file is not there', () => {
    expect(key({ probe: () => 'absent' }).state).toBe('missing');
  });

  it('is unreadable - not missing - when the file is there and the probe is refused', () => {
    // The whole point: `existsSync` collapses these two, and collapsing them is what told a Windows operator their key had never been written.
    const state = key({ probe: () => 'unreadable' });
    expect(state.state).toBe('unreadable');
    expect(state.keyError).toBe('permission denied');
    expect(state.state).not.toBe('missing');
  });

  it('is unreadable and a permission problem when the probe found the file and the open was refused', () => {
    // The 2026-12-30 Windows proof: `stat` answered because the directory granted the account traverse, and `open` answered EPERM because the key file's
    // own ACL did not name it. The state and the problem kind both come from the error, so the operator is sent to a grant and not to a different file.
    const refused = Object.assign(new Error("EPERM: operation not permitted, open 'C:\\keys\\identity.key'"), { code: 'EPERM' });
    const state = key({ readPublicKey: () => { throw refused; } });
    expect(state.state).toBe('unreadable');
    expect(state.keyProblem).toBe('permission');
    expect(state.keyError).toContain('EPERM');
    const sentence = sentenceOf(evidence({
      keyState: state.state,
      keyProblem: state.keyProblem,
      keyError: state.keyError,
      runningAs: 'clinic-recovery',
    }));
    expect(sentence).toContain('is there and this process could not read it');
    expect(sentence).toContain('clinic-recovery');
    expect(sentence).not.toContain('could not be read as a key');
  });

  it('is unreadable and a content problem when the file was read and is not a key', () => {
    const decoder = Object.assign(new Error('error:1E08010C:DECODER routines::unsupported'), { code: 'ERR_OSSL_ASN1_HEADER_TOO_LONG' });
    const state = key({ readPublicKey: () => { throw decoder; } });
    expect(state.state).toBe('unreadable');
    expect(state.keyProblem).toBe('content');
  });

  it('is match or mismatch from the key it read', () => {
    expect(key().state).toBe('match');
    expect(key({ identityPublicKey: 'another-clinic' }).state).toBe('mismatch');
  });

  it('keeps the permission sentence off a key that was read and is not a key', () => {
    // Two different next steps hide behind one state: a grant, or a different file. The permission sentence would send an operator to a grant for a
    // file that is simply the wrong one, so it is only used when the probe was refused.
    const sentence = sentenceOf(evidence({
      keyState: 'unreadable',
      keyFile: 'C:\\clinic\\keys\\identity.key',
      keyError: 'error:1E08010C:DECODER routines::unsupported',
      keyProblem: 'content',
    }));
    expect(sentence).toContain('could not be read as a key');
    expect(sentence).not.toContain('give that account read access');
  });

  it('names the account the process runs as when the key cannot be read, and does not blame the machine for a file it has', () => {
    const sentence = sentenceOf(evidence({
      keyState: 'unreadable',
      keyFile: 'C:\\ProgramData\\Kelancare\\keys\\identity.key',
      keyError: 'permission denied',
      keyProblem: 'permission',
      runningAs: 'NT SERVICE\\clinic-recovery',
    }));
    expect(sentence).toContain('is there and this process could not read it');
    expect(sentence).toContain('NT SERVICE\\clinic-recovery');
    expect(sentence).toContain('give that account read access');
    // The sentence an unreadable key must never produce: the machine was given the key, and it is the grant that is wrong.
    expect(sentence).not.toContain('was not given the key');
  });

  it('says so plainly when the account cannot be named rather than leaving a blank', () => {
    const sentence = sentenceOf(evidence({
      keyState: 'unreadable',
      keyFile: 'C:\\keys\\identity.key',
      keyProblem: 'permission',
    }));
    expect(sentence).toContain('an account this command could not name');
  });
});

describe('the refusal names where this command looked', () => {
  it('names every candidate path in the not-offered sentence, in one sentence', () => {
    const sentence = sentenceOf(evidence({
      keyState: 'not-offered',
      keyFile: undefined,
      keyCandidates: [
        'C:\\ProgramData\\Kelancare\\keys\\identity.key',
        'C:\\Program Files\\KelanCare\\keys\\identity.key',
      ],
    }));
    expect(sentence).toContain('no installation key file was found where this command looks');
    expect(sentence).toContain('C:\\ProgramData\\Kelancare\\keys\\identity.key');
    expect(sentence).toContain('C:\\Program Files\\KelanCare\\keys\\identity.key');
    // Still the same instruction, and still not a paragraph: the operator's next step has to survive the longer sentence.
    expect(sentence).toContain('Pass the installation key file if this is the computer the clinic came from');
  });

  it('says the paths are the ones it checks when the caller named none, rather than naming nothing', () => {
    const sentence = sentenceOf(evidence({ keyState: 'not-offered', keyFile: undefined, keyCandidates: [] }));
    expect(sentence).toContain('the paths this command checks');
    expect(sentence).not.toContain('looks -  -');
  });

  it('does not put the candidate list on the sentence for a stated path', () => {
    // A stated path is not a search: the operator already said where, so naming the defaults would name files nobody looked at.
    const sentence = sentenceOf(evidence({
      keyState: 'missing',
      keyFile: 'D:\\typo\\identity.key',
      keyCandidates: ['C:\\ProgramData\\Kelancare\\keys\\identity.key'],
    }));
    expect(sentence).toContain('D:\\typo\\identity.key');
    expect(sentence).not.toContain('C:\\ProgramData\\Kelancare\\keys\\identity.key');
  });
});
