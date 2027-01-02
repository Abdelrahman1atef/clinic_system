import { createHash } from 'crypto';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

import { evaluateLicence, type LicenceFact } from '../../src/cli/update/licence';
import { readManifest } from '../../src/cli/update/manifest';

/**
 * 079 (licence): the update gate's licence branch.
 *
 * Two rules, and the second is the one that would be easy to get wrong: a lapsed paid period closes updates, and a security fix is the one thing it
 * lets through - while every other reason to refuse a package still refuses it, because a lapse says nothing about whether a package can be trusted.
 */

const lapsed: LicenceFact = { updates: false, reason: 'the paid period ended on 2028-01-01T23:59:59.999Z.' };
const licensed: LicenceFact = { updates: true, reason: 'this installation is licensed until 2028-01-01T23:59:59.999Z.' };

describe('the licence branch of the update gate', () => {
  it('refuses a feature release on a lapsed installation with code 3, and says what still works', () => {
    const decision = evaluateLicence(lapsed, { version: '1.4.2', security: false });
    expect('refusal' in decision).toBe(true);
    if (!('refusal' in decision)) return;
    // Code 3, not 4: the package is fine, this installation cannot take it. A 4 sends a support person looking for a forged package.
    expect(decision.refusal.code).toBe(3);
    expect(decision.refusal.message).toContain('1.4.2');
    expect(decision.refusal.message).toContain('Clinical work and the backup on this machine are unaffected');
    expect(decision.refusal.message).toContain('A security fix will still reach this installation');
    // The screen must not read as "you get nothing at all": the promise is in the same sentence as the refusal, not only in the docs.
    expect(decision.refusal.message).toContain('ordinary updates resume when a renewed licence is imported');
  });

  it('lets a security fix through a lapsed installation, and says why in a form the journal can record', () => {
    const decision = evaluateLicence(lapsed, { version: '1.4.3', security: true });
    expect('override' in decision && decision.override).toEqual({ kind: 'security-fix', version: '1.4.3', reason: lapsed.reason });
  });

  it('says nothing about a licensed installation, whatever the package is', () => {
    expect(evaluateLicence(licensed, { version: '1.4.2', security: false })).toEqual({ override: null });
    expect(evaluateLicence(licensed, { version: '1.4.3', security: true })).toEqual({ override: null });
  });

  it('has no opinion where there is no licence surface, so a hosted installation is not stopped by this rule', () => {
    expect(evaluateLicence(undefined, { version: '1.4.2', security: false })).toEqual({ override: null });
  });
});

describe('the manifest\'s security flag', () => {
  const packageWith = (extra: Record<string, unknown>) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'update-package-'));
    // The bytes the manifest describes: `readManifest` hashes the installer and refuses a package whose digest does not match, so a fixture with a
    // made-up digest never reaches the flag it is testing.
    const installer = 'binary';
    writeFileSync(path.join(dir, 'installer.exe'), installer, 'utf8');
    writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        product: 'kelancare',
        version: '1.4.2',
        schema: { from: [['0_init']], to: '20270101000000_licence' },
        trust_epoch: 1,
        installer: { file: 'installer.exe', sha256: createHash('sha256').update(installer).digest('hex') },
        released_at: '2027-01-01T00:00:00.000Z',
        ...extra,
      }),
      'utf8',
    );
    return dir;
  };

  it('reads a package that says it is a security fix, and one that says nothing at all', () => {
    const fix = readManifest(packageWith({ security: true }));
    expect(fix.ok && fix.manifest.security).toBe(true);
    // Optional: every package built before the field existed still parses, and reads as "not a fix" rather than as a broken manifest.
    const older = readManifest(packageWith({}));
    expect(older.ok).toBe(true);
    expect(older.ok && older.manifest.security).toBeUndefined();
  });

  it('refuses a flag that is present and is not a boolean, rather than guessing at what it meant', () => {
    const wrong = readManifest(packageWith({ security: 'false' }));
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) {
      expect(wrong.refusal.code).toBe(4);
      expect(wrong.refusal.message).toContain('security flag');
    }
  });
});
