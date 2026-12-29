import { Client } from 'pg';

import { TEST_DATABASE_URL } from '../setup/env';

/**
 * T132 (079 WP-04): the transfer record's constraints, proven by a refused write.
 *
 * A constraint is not covered by appearing in a migration. Each case below tries the write that must not land and requires PostgreSQL to refuse
 * it: two current certificates for one installation, a fifth state, and an approval with nobody behind it. The rows are removed afterwards, so
 * the case can run more than once against the same database.
 *
 * These are the three constraints the record's coherence rests on. They say nothing about whether an unreachable old host is fenced - they
 * cannot, and the migration's header says so.
 */

const INSTALLATION = 'test-installation-transfer-constraints';

describe('the transfer record refuses the writes that would make it incoherent', () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
  });

  afterAll(async () => {
    await client.query('DELETE FROM installation_certificates WHERE installation = $1', [INSTALLATION]);
    await client.query('DELETE FROM installation_transfers WHERE to_installation = $1', [INSTALLATION]);
    await client.end();
  });

  beforeEach(async () => {
    await client.query('DELETE FROM installation_certificates WHERE installation = $1', [INSTALLATION]);
    await client.query('DELETE FROM installation_transfers WHERE to_installation = $1', [INSTALLATION]);
  });

  it('refuses a second current certificate for one installation, and accepts it once the first is retired', async () => {
    // The partial unique index is the mechanism; this is the write it has to refuse. The second half is the control: the same insert succeeds
    // when the first row is no longer current, so the case is not passing on a table that refuses everything.
    await client.query(
      `INSERT INTO installation_certificates (id, installation, thumbprint, is_current) VALUES ($1, $2, $3, true)`,
      ['cert-1', INSTALLATION, 'A'.repeat(64)]
    );

    await expect(
      client.query(`INSERT INTO installation_certificates (id, installation, thumbprint, is_current) VALUES ($1, $2, $3, true)`, [
        'cert-2',
        INSTALLATION,
        'B'.repeat(64),
      ])
    ).rejects.toThrow(/installation_certificates_current/);

    await client.query(`UPDATE installation_certificates SET is_current = false, retired_at = now() WHERE id = 'cert-1'`);
    await expect(
      client.query(`INSERT INTO installation_certificates (id, installation, thumbprint, is_current) VALUES ($1, $2, $3, true)`, [
        'cert-2',
        INSTALLATION,
        'B'.repeat(64),
      ])
    ).resolves.toBeDefined();
  });

  it('refuses a state that is not one of the four', async () => {
    await expect(
      client.query(
        `INSERT INTO installation_transfers (id, from_installation, to_installation, certificate_thumbprint, state)
         VALUES ($1, $2, $3, $4, 'promoted')`,
        ['transfer-1', 'host-a', INSTALLATION, 'A'.repeat(64)]
      )
    ).rejects.toThrow(/installation_transfers_state/);
  });

  it('refuses an approved transfer with nobody behind the approval', async () => {
    await expect(
      client.query(
        `INSERT INTO installation_transfers (id, from_installation, to_installation, certificate_thumbprint, state)
         VALUES ($1, $2, $3, $4, 'approved')`,
        ['transfer-2', 'host-a', INSTALLATION, 'A'.repeat(64)]
      )
    ).rejects.toThrow(/installation_transfers_approved_by_person/);

    // And the control: the same row with a person behind it lands.
    await expect(
      client.query(
        `INSERT INTO installation_transfers (id, from_installation, to_installation, certificate_thumbprint, state, approved_at, approved_by)
         VALUES ($1, $2, $3, $4, 'approved', now(), 'operator@clinic.example')`,
        ['transfer-3', 'host-a', INSTALLATION, 'A'.repeat(64)]
      )
    ).resolves.toBeDefined();
  });
});
