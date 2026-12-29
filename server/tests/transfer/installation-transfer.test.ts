import fs from 'fs';
import path from 'path';

import {
  canWriteRecord,
  promotionRefusal,
  type TransferRecord,
} from '../../src/shared/installation-transfer/installation-transfer';

/**
 * T132 (079 WP-04): the transfer record, and the two things it has to be.
 *
 * 1. **A promotion needs an approved record.** The plan asks for "a recorded approval to move the clinic" (§19.5); without the record, a
 *    replacement that happens to hold a certificate is a machine that promoted itself.
 * 2. **The record cannot be rewritten by the host it demotes.** That is not a policy check on a role - a policy check is a thing a demoted
 *    host can be argued past - it is the shape of the write: the demoted host holds the previous thumbprint, and the write requires the
 *    current one, so the only machine that can write the record is the machine the record names. The table is owner-only as well
 *    (`db-roles.ts`), and that is asserted below rather than assumed.
 *
 * The host-side refusal is not here: a workstation refusing an unknown fingerprint is the pairing path's, not ours.
 */

const approved: TransferRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  fromInstallation: 'host-a',
  toInstallation: 'host-b',
  certificateThumbprint: 'B'.repeat(64),
  previousThumbprint: 'A'.repeat(64),
  recoveryPoint: 'hourly/20261229T073444Z.dump.age',
  backupAgeSeconds: 312,
  state: 'approved',
  terms: null,
};

describe('a promotion needs an approved transfer record', () => {
  it('refuses when there is no record at all', () => {
    expect(promotionRefusal(null, approved.certificateThumbprint)).toContain('no approved transfer');
  });

  it('refuses a record that is only requested, and one that is already completed', () => {
    expect(promotionRefusal({ ...approved, state: 'requested' }, approved.certificateThumbprint)).not.toBeNull();
    expect(promotionRefusal({ ...approved, state: 'completed' }, approved.certificateThumbprint)).not.toBeNull();
    expect(promotionRefusal({ ...approved, state: 'abandoned' }, approved.certificateThumbprint)).not.toBeNull();
  });

  it('lets an approved record through, and only for the certificate it names', () => {
    expect(promotionRefusal(approved, approved.certificateThumbprint)).toBeNull();
    expect(promotionRefusal(approved, 'C'.repeat(64))).not.toBeNull();
  });
});

describe('the record cannot be rewritten by the host it demotes', () => {
  it('lets the promoted host write it and refuses the demoted one', () => {
    // The two halves in one run: a rule that refuses both would pass the second assertion alone, and a rule that allows both would pass the
    // first. Only the pair says the thumbprint is what decides.
    expect(canWriteRecord(approved, approved.certificateThumbprint)).toBe(true);
    expect(canWriteRecord(approved, approved.previousThumbprint as string)).toBe(false);
  });

  it('refuses a machine that is neither the old host nor the new one', () => {
    expect(canWriteRecord(approved, 'D'.repeat(64))).toBe(false);
  });

  it('refuses a host that presents nothing', () => {
    expect(canWriteRecord(approved, '')).toBe(false);
  });
});

describe('the table is owner-only, in the tree rather than in a document', () => {
  it('is named in db-roles.ts where the application roles are refused', () => {
    // A row the application role can write is not evidence: a demoted host runs as the application role, and if it can reach the row it can
    // un-demote itself. The same mechanism `installation_states` uses, asserted here so removing the entry is a failing test.
    const roles = fs.readFileSync(path.resolve(__dirname, '../../src/cli/db-roles.ts'), 'utf8');
    expect(roles).toContain('installation_transfers');
  });
});

describe('one current certificate per installation, made unrepresentable rather than checked', () => {
  it('has a partial unique index on the installation where the row is current', () => {
    // Two current rows cannot exist even under a bad write, which is stronger than a rule that asks the writer to be careful. The previous
    // thumbprints stay for history and are never an authorisation: nothing reads them to decide, and this index is why they cannot become a
    // fallback by accident later.
    const migrations = fs.readdirSync(path.resolve(__dirname, '../../../prisma/migrations'));
    const sql = migrations
      .filter((name) => name.includes('transfer'))
      .map((name) => fs.readFileSync(path.resolve(__dirname, '../../../prisma/migrations', name, 'migration.sql'), 'utf8'))
      .join('\n');
    expect(sql).toContain('CREATE UNIQUE INDEX');
    expect(sql).toContain('WHERE');
    expect(sql).toContain('is_current');
  });
});
