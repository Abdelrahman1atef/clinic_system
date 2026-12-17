import appPrisma from '../../src/config/db';
import { prisma, disconnectDb } from '../setup/db';
import { currentRole, forgetCache, readState } from '../../src/shared/installation-state/installation-state.repository';

/**
 * T039-01 (079 WP-05): the row that decides whether the installation accepts writes is readable by the application roles and writable by nobody
 * but the owner.
 *
 * The freeze in `recovery.middleware.ts` runs in the application process, so the grant is the difference between a fence and a suggestion: with
 * UPDATE in hand the application's own connection can lift its own freeze, and the transition this feature exists to make deliberate happens
 * with no record (#215). `clinic_bypass` is checked too, because `backup.sh` runs on that connection and `db-roles.ts` grants both.
 */
describe('the application roles read the installation state and never write it', () => {
  afterAll(disconnectDb);

  it('reads the row the middleware guards on, as the application role', async () => {
    forgetCache();
    expect(['live', 'recovered']).toContain((await readState()).mode);
  });

  it('is refused an update, an insert and a delete as the application role', async () => {
    await expect(appPrisma.$executeRawUnsafe(`UPDATE installation_states SET mode = 'live' WHERE id = 'installation'`))
      .rejects.toThrow(/permission denied/i);
    await expect(appPrisma.$executeRawUnsafe(`INSERT INTO installation_states (id, mode) VALUES ('second', 'live')`))
      .rejects.toThrow(/permission denied/i);
    await expect(appPrisma.$executeRawUnsafe(`DELETE FROM installation_states WHERE id = 'installation'`))
      .rejects.toThrow(/permission denied/i);
  });

  it('revokes the writes from both application roles in the catalogue, not just the one this suite can connect as', async () => {
    // The statement revokes from clinic_app and clinic_bypass. Dropping either role from it leaves every other case in this file passing, so the
    // catalogue is read directly: SELECT stays for both, and INSERT, UPDATE and DELETE are gone for both.
    const rows = await prisma.$queryRaw<{ role: string; privilege: string; can: boolean }[]>`
      SELECT r AS role, p AS privilege, has_table_privilege(r, 'public.installation_states', p) AS can
      FROM unnest(ARRAY['clinic_app', 'clinic_bypass']) AS r,
           unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p`;
    expect(rows).toHaveLength(8);
    for (const row of rows) expect([row.role, row.privilege, row.can]).toEqual([row.role, row.privilege, row.privilege === 'SELECT']);
  });

  it('is written by the owner, which is the connection the two CLIs must use', async () => {
    // `currentRole()` reports the connection it is running on, and in this process that is the application role - the connection both CLIs
    // refuse. The writes below go through the owner client (`setup/db`'s `prisma`), which is what `recovery-arm` and `recovery-activate` have
    // to be pointed at; the assertion above the writes is that the test's own two connections really are two different roles.
    expect(await currentRole()).toMatch(/^clinic_(app|bypass)$/);
    const [owner] = await prisma.$queryRaw<{ role: string }[]>`SELECT current_user::text AS role`;
    expect(owner.role).not.toMatch(/^clinic_(app|bypass)$/);
    // Upsert rather than update: the test reset empties every table, so the migration's seed row may not be there.
    await prisma.$executeRawUnsafe(
      `INSERT INTO installation_states (id, mode, armed_at, session_epoch, operator, reason)
       VALUES ('installation', 'recovered', now(), now(), 'rehearsal', 'grant test')
       ON CONFLICT (id) DO UPDATE SET mode = 'recovered', armed_at = now(), session_epoch = now(), operator = 'rehearsal', reason = 'grant test'`,
    );
    forgetCache();
    expect((await readState()).mode).toBe('recovered');
    await prisma.$executeRawUnsafe(
      `UPDATE installation_states SET mode = 'live', activated_at = now(), activated_by = 'rehearsal' WHERE id = 'installation'`,
    );
    forgetCache();
    expect((await readState()).mode).toBe('live');
  });
});
