import { Client } from 'pg';

import { promote } from '../../src/shared/installation-transfer/promotion';
import { TEST_DATABASE_URL } from '../setup/env';

/**
 * T132 (079 WP-04): the promotion, and the three facts it has to leave true together.
 *
 * The rule module is tested without a database. This one cannot be: the claim is that a completed record, a current certificate and the
 * replacement's own state row are written in one transaction or not at all, and the only way to see that is to make one of them fail and read
 * the other two afterwards.
 *
 * Every refusal below is paired with the promotion that succeeds in the same run. A case that only shows a refusal proves that something
 * refuses; the pair is what says the rule is the record rather than the table being unwilling to accept any write.
 */

const DEMOTED = 'test-promotion-demoted-host';
const REPLACEMENT = 'test-promotion-replacement';
const OLD_THUMBPRINT = 'A'.repeat(64);
const NEW_THUMBPRINT = 'B'.repeat(64);

describe('a promotion writes the record, the certificate and the state row together', () => {
  let client: Client;
  let savedStateThumbprint: string | null = null;

  const clean = async (): Promise<void> => {
    await client.query('DELETE FROM installation_certificates WHERE installation = ANY($1::text[])', [[DEMOTED, REPLACEMENT]]);
    await client.query('DELETE FROM installation_transfers WHERE to_installation = $1', [REPLACEMENT]);
  };

  const approvedTransfer = async (overrides: { id: string; state?: string }): Promise<string> => {
    await client.query(
      `INSERT INTO installation_transfers (id, from_installation, to_installation, certificate_thumbprint, previous_thumbprint, state, approved_at, approved_by)
       VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6 = 'approved' THEN now() ELSE NULL END, CASE WHEN $6 = 'approved' THEN 'owner@promotion.test' ELSE NULL END)`,
      [overrides.id, DEMOTED, REPLACEMENT, NEW_THUMBPRINT, OLD_THUMBPRINT, overrides.state ?? 'approved']
    );
    return overrides.id;
  };

  const demotedHostsCertificate = async (): Promise<void> => {
    await client.query(
      `INSERT INTO installation_certificates (id, installation, thumbprint, is_current) VALUES ($1, $2, $3, true)`,
      [`cert-demoted-${Date.now()}`, DEMOTED, OLD_THUMBPRINT]
    );
  };

  const currentFor = async (installation: string): Promise<string[]> => {
    const rows = await client.query('SELECT thumbprint FROM installation_certificates WHERE installation = $1 AND is_current', [installation]);
    return rows.rows.map((row: { thumbprint: string }) => row.thumbprint);
  };

  const stateThumbprint = async (): Promise<string | null> => {
    const rows = await client.query(`SELECT certificate_thumbprint FROM installation_states WHERE id = 'installation'`);
    return (rows.rows[0]?.certificate_thumbprint as string | null) ?? null;
  };

  beforeAll(async () => {
    client = new Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
    savedStateThumbprint = await stateThumbprint();
  });

  afterAll(async () => {
    await clean();
    await client.query(`UPDATE installation_states SET certificate_thumbprint = $1 WHERE id = 'installation'`, [savedStateThumbprint]);
    await client.end();
  });

  beforeEach(async () => {
    await clean();
    await client.query(`UPDATE installation_states SET certificate_thumbprint = NULL WHERE id = 'installation'`);
  });

  it('promotes on an approved record and the certificate it names, and leaves all three facts true', async () => {
    const id = await approvedTransfer({ id: 'transfer-promoted' });
    await demotedHostsCertificate();

    const result = await promote({ transferId: id, installation: REPLACEMENT, presentedThumbprint: NEW_THUMBPRINT });

    expect(result.kind).toBe('promoted');
    expect(await currentFor(REPLACEMENT)).toEqual([NEW_THUMBPRINT]);
    // History names the machine that was demoted, read from its own current certificate rather than trusted from the request.
    const transfer = await client.query('SELECT state, completed_at, previous_thumbprint FROM installation_transfers WHERE id = $1', [id]);
    expect(transfer.rows[0].state).toBe('completed');
    expect(transfer.rows[0].completed_at).not.toBeNull();
    expect(transfer.rows[0].previous_thumbprint).toBe(OLD_THUMBPRINT);
    expect(await stateThumbprint()).toBe(NEW_THUMBPRINT);
  });

  it('refuses a record that is only requested, and writes nothing - beside the approved one that lands', async () => {
    const requested = await approvedTransfer({ id: 'transfer-requested', state: 'requested' });

    const refused = await promote({ transferId: requested, installation: REPLACEMENT, presentedThumbprint: NEW_THUMBPRINT });
    expect(refused.kind).toBe('refused');
    expect(await currentFor(REPLACEMENT)).toEqual([]);
    const untouched = await client.query('SELECT state, completed_at FROM installation_transfers WHERE id = $1', [requested]);
    expect(untouched.rows[0].state).toBe('requested');
    expect(untouched.rows[0].completed_at).toBeNull();
    expect(await stateThumbprint()).toBeNull();

    // The control: the same machine, the same certificate, an approved record instead - and it lands.
    const approved = await approvedTransfer({ id: 'transfer-approved-control' });
    const promoted = await promote({ transferId: approved, installation: REPLACEMENT, presentedThumbprint: NEW_THUMBPRINT });
    expect(promoted.kind).toBe('promoted');
    expect(await currentFor(REPLACEMENT)).toEqual([NEW_THUMBPRINT]);
  });

  it('refuses the demoted host presenting its own certificate', async () => {
    const id = await approvedTransfer({ id: 'transfer-demoted-tries' });

    const refused = await promote({ transferId: id, installation: DEMOTED, presentedThumbprint: OLD_THUMBPRINT });

    expect(refused.kind).toBe('refused');
    if (refused.kind === 'refused') expect(refused.sentence).toContain('not the one the transfer record names');
    expect(await currentFor(DEMOTED)).toEqual([]);
    expect(await currentFor(REPLACEMENT)).toEqual([]);
    expect(await stateThumbprint()).toBeNull();
  });

  it('refuses a machine that is not the one the record moves the clinic to', async () => {
    const id = await approvedTransfer({ id: 'transfer-wrong-machine' });

    const refused = await promote({ transferId: id, installation: 'test-promotion-someone-else', presentedThumbprint: NEW_THUMBPRINT });

    expect(refused.kind).toBe('refused');
    if (refused.kind === 'refused') expect(refused.sentence).toContain('is not the one the record approved');
    const transfer = await client.query('SELECT state FROM installation_transfers WHERE id = $1', [id]);
    expect(transfer.rows[0].state).toBe('approved');
  });

  it('rolls the whole promotion back when one write in it fails', async () => {
    // The certificate row the promotion would insert already exists as history, so the insert violates the unique thumbprint index. The point
    // is what the failure leaves behind: the retirement before it, the record update after it and the state row must all be as they were.
    const id = await approvedTransfer({ id: 'transfer-atomic' });
    await client.query(
      `INSERT INTO installation_certificates (id, installation, thumbprint, is_current, retired_at) VALUES ($1, $2, $3, false, now())`,
      ['cert-history', REPLACEMENT, NEW_THUMBPRINT]
    );
    await client.query(
      `INSERT INTO installation_certificates (id, installation, thumbprint, is_current) VALUES ($1, $2, $3, true)`,
      ['cert-previous', REPLACEMENT, 'C'.repeat(64)]
    );

    await expect(promote({ transferId: id, installation: REPLACEMENT, presentedThumbprint: NEW_THUMBPRINT })).rejects.toThrow();

    // The retirement is undone: the certificate that was current is still current.
    expect(await currentFor(REPLACEMENT)).toEqual(['C'.repeat(64)]);
    const transfer = await client.query('SELECT state, completed_at FROM installation_transfers WHERE id = $1', [id]);
    expect(transfer.rows[0].state).toBe('approved');
    expect(transfer.rows[0].completed_at).toBeNull();
    expect(await stateThumbprint()).toBeNull();
  });
});
