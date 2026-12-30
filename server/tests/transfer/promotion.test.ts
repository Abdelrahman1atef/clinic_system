import { PrismaClient } from '@prisma/client';
import { Client } from 'pg';

import prisma from '../../src/config/db';
import { promote, type PromotionInput, type PromotionResult } from '../../src/shared/installation-transfer/promotion';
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
 *
 * The promotion runs on the owner connection, because the two tables are owner-only: that is the property which stops a demoted host, running
 * as `clinic_app`, from rewriting the record. The last case proves that refusal with the application client rather than asserting it in prose.
 *
 * The demoted host's certificate and the record's own `previous_thumbprint` are deliberately different values in the promoting case. If they
 * agreed, the stored `previous_thumbprint` could have come from either and the case would pass while the code trusted the record.
 */

const DEMOTED = 'test-promotion-demoted-host';
const REPLACEMENT = 'test-promotion-replacement';
const OLD_THUMBPRINT = 'A'.repeat(64);
const NEW_THUMBPRINT = 'B'.repeat(64);
/** What the record claims the demoted host holds. Wrong on purpose: the certificate is the source, and the case says so. */
const RECORDS_STALE_CLAIM = 'D'.repeat(64);

describe('a promotion writes the record, the certificate and the state row together', () => {
  let client: Client;
  let owner: PrismaClient;
  let savedStateThumbprint: string | null = null;

  // The owner connection: TEST_DATABASE_URL is the role the migrations run as, which is the role a promotion is performed by.
  const promoteInTransaction = (input: PromotionInput): Promise<PromotionResult> => owner.$transaction((tx) => promote(tx, input));

  const clean = async (): Promise<void> => {
    await client.query('DELETE FROM installation_certificates WHERE installation = ANY($1::text[])', [[DEMOTED, REPLACEMENT]]);
    await client.query('DELETE FROM installation_transfers WHERE to_installation = $1', [REPLACEMENT]);
  };

  const transfer = async (input: { id: string; state?: string; recordPrevious?: string | null }): Promise<string> => {
    const state = input.state ?? 'approved';
    // The booleans are decided here and passed as parameters: a CASE comparing a parameter that is also the `state` column makes PostgreSQL
    // deduce two types for one placeholder, and the statement is refused before any case runs.
    await client.query(
      `INSERT INTO installation_transfers
         (id, from_installation, to_installation, certificate_thumbprint, previous_thumbprint, state, approved_at, approved_by)
       VALUES ($1::varchar(36), $2::varchar(120), $3::varchar(120), $4::varchar(64), $5::varchar(64), $6::varchar(20),
               CASE WHEN $7::boolean THEN now() ELSE NULL END,
               CASE WHEN $7::boolean THEN 'owner@promotion.test' ELSE NULL END)`,
      [input.id, DEMOTED, REPLACEMENT, NEW_THUMBPRINT, input.recordPrevious === undefined ? OLD_THUMBPRINT : input.recordPrevious, state, state === 'approved']
    );
    return input.id;
  };

  const demotedHostsCertificate = async (thumbprint: string): Promise<void> => {
    await client.query(
      `INSERT INTO installation_certificates (id, installation, thumbprint, is_current) VALUES ($1, $2, $3, true)`,
      [`cert-demoted-${thumbprint.slice(0, 4)}`, DEMOTED, thumbprint]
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
    // The installation's state row exists on every installation that has been set up, and the promotion refuses without it rather than
    // inventing one (a new row would also invent its `mode`). The test database is not a set-up installation, so the row is created here and
    // its previous contents restored afterwards.
    await client.query(`INSERT INTO installation_states (id) VALUES ('installation') ON CONFLICT (id) DO NOTHING`);
    owner = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
    savedStateThumbprint = await stateThumbprint();
  });

  afterAll(async () => {
    await clean();
    await client.query(`UPDATE installation_states SET certificate_thumbprint = $1 WHERE id = 'installation'`, [savedStateThumbprint]);
    await client.end();
    await owner.$disconnect();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await clean();
    await client.query(`UPDATE installation_states SET certificate_thumbprint = NULL WHERE id = 'installation'`);
  });

  it('promotes on an approved record and the certificate it names, and leaves all three facts true', async () => {
    // The record's own claim about the demoted host is stale, and the certificate says otherwise: the stored value must be the certificate's.
    const id = await transfer({ id: 'transfer-promoted', recordPrevious: RECORDS_STALE_CLAIM });
    await demotedHostsCertificate(OLD_THUMBPRINT);

    const result = await promoteInTransaction({ transferId: id, installation: REPLACEMENT, presentedThumbprint: NEW_THUMBPRINT });

    expect(result.kind).toBe('promoted');
    expect(await currentFor(REPLACEMENT)).toEqual([NEW_THUMBPRINT]);
    const row = await client.query(
      'SELECT state, completed_at, fence_closed_at, previous_thumbprint FROM installation_transfers WHERE id = $1',
      [id]
    );
    expect(row.rows[0].state).toBe('completed');
    expect(row.rows[0].completed_at).not.toBeNull();
    // The fence is the promotion's own instant, from the database's clock, in the same statement: equal to `completed_at` and not merely close,
    // because one `now()` writes both. A null here is the defect this line exists for - the activation would refuse every promoted transfer for
    // missing isolation evidence and no downtime would ever be recorded for a real move.
    expect(row.rows[0].fence_closed_at).not.toBeNull();
    expect(row.rows[0].fence_closed_at).toEqual(row.rows[0].completed_at);
    // Read from the demoted host's current certificate, not from the record and not from the caller: both of those say something else here.
    expect(row.rows[0].previous_thumbprint).toBe(OLD_THUMBPRINT);
    expect(await stateThumbprint()).toBe(NEW_THUMBPRINT);
  });

  it('refuses a record that is only requested, and writes nothing - beside the approved one that lands', async () => {
    const requested = await transfer({ id: 'transfer-requested', state: 'requested' });

    const refused = await promoteInTransaction({ transferId: requested, installation: REPLACEMENT, presentedThumbprint: NEW_THUMBPRINT });
    expect(refused.kind).toBe('refused');
    expect(await currentFor(REPLACEMENT)).toEqual([]);
    const untouched = await client.query('SELECT state, completed_at FROM installation_transfers WHERE id = $1', [requested]);
    expect(untouched.rows[0].state).toBe('requested');
    expect(untouched.rows[0].completed_at).toBeNull();
    expect(await stateThumbprint()).toBeNull();

    // The control: the same machine, the same certificate, an approved record instead - and it lands.
    const approved = await transfer({ id: 'transfer-approved-control' });
    const promoted = await promoteInTransaction({ transferId: approved, installation: REPLACEMENT, presentedThumbprint: NEW_THUMBPRINT });
    expect(promoted.kind).toBe('promoted');
    expect(await currentFor(REPLACEMENT)).toEqual([NEW_THUMBPRINT]);
  });

  it('refuses the demoted host presenting its own certificate', async () => {
    const id = await transfer({ id: 'transfer-demoted-tries' });

    const refused = await promoteInTransaction({ transferId: id, installation: DEMOTED, presentedThumbprint: OLD_THUMBPRINT });

    expect(refused.kind).toBe('refused');
    if (refused.kind === 'refused') expect(refused.sentence).toContain('not the one the transfer record names');
    expect(await currentFor(DEMOTED)).toEqual([]);
    expect(await currentFor(REPLACEMENT)).toEqual([]);
    expect(await stateThumbprint()).toBeNull();
  });

  it('refuses a machine that is not the one the record moves the clinic to', async () => {
    const id = await transfer({ id: 'transfer-wrong-machine' });

    const refused = await promoteInTransaction({
      transferId: id,
      installation: 'test-promotion-someone-else',
      presentedThumbprint: NEW_THUMBPRINT,
    });

    expect(refused.kind).toBe('refused');
    if (refused.kind === 'refused') expect(refused.sentence).toContain('is not the one the record approved');
    const row = await client.query('SELECT state FROM installation_transfers WHERE id = $1', [id]);
    expect(row.rows[0].state).toBe('approved');
  });

  it('refuses the application role the record it would have to lock, which is what stops a demoted host un-demoting itself', async () => {
    // The claim the two tables rest on, executed rather than described. The application role may *read* the record - the revokes take the
    // writes, not the reads - so a plain SELECT passes and proves nothing. What it may not do is lock it: `SELECT ... FOR UPDATE` needs UPDATE
    // privilege as well, and that is the first statement of a promotion. The role a demoted host runs as cannot get past it, which is why it
    // cannot un-demote itself. The owner connection in the cases above can.
    await transfer({ id: 'transfer-app-role' });
    await expect(prisma.$queryRawUnsafe('SELECT id FROM installation_transfers WHERE id = $1 FOR UPDATE', 'transfer-app-role')).rejects.toThrow(
      /permission denied for table installation_transfers/
    );
  });

  it('rolls the whole promotion back when one write in it fails', async () => {
    // The certificate row the promotion would insert already exists as history, so the insert violates the unique thumbprint index. The point
    // is what the failure leaves behind: the retirement before it, the record update after it and the state row must all be as they were.
    const id = await transfer({ id: 'transfer-atomic' });
    await client.query(
      `INSERT INTO installation_certificates (id, installation, thumbprint, is_current, retired_at) VALUES ($1, $2, $3, false, now())`,
      ['cert-history', REPLACEMENT, NEW_THUMBPRINT]
    );
    await client.query(
      `INSERT INTO installation_certificates (id, installation, thumbprint, is_current) VALUES ($1, $2, $3, true)`,
      ['cert-previous', REPLACEMENT, 'C'.repeat(64)]
    );

    // The reason it throws, not merely that it threw: a permission denial (42501), a missing table or any other fault would also reject and
    // also leave the rows alone, so a bare `rejects.toThrow()` would pass on a case that never reached the write it is named for. Prisma
    // reports a raw unique violation by its SQLSTATE and the key that collided, not by the index's name, so the assertion is the code and the
    // key - `Key (installation, thumbprint)=(...) already exists` - which only this write can produce.
    await expect(
      promoteInTransaction({ transferId: id, installation: REPLACEMENT, presentedThumbprint: NEW_THUMBPRINT })
    ).rejects.toThrow(/23505[\s\S]*installation, thumbprint/);

    // The retirement is undone: the certificate that was current is still current.
    expect(await currentFor(REPLACEMENT)).toEqual(['C'.repeat(64)]);
    const row = await client.query('SELECT state, completed_at FROM installation_transfers WHERE id = $1', [id]);
    expect(row.rows[0].state).toBe('approved');
    expect(row.rows[0].completed_at).toBeNull();
    expect(await stateThumbprint()).toBeNull();
  });
});
