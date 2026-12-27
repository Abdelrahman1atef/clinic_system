import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit, waitForAudit } from '../setup/audit';
import { runBootstrap, BootstrapRefusal, type BootstrapArgs } from '../../src/cli/bootstrap';
import { appointOwnerOnExistingClinic, refuseWhenAnOwnerExists } from '../../src/cli/appoint-owner';

/**
 * #920 / #743: appointing an Owner on a clinic that has none.
 *
 * The state this repairs was measured on a clinic's machine on 2026-12-27: the clinic existed, its Owner account did not, `--has-owner` answered 0, and
 * every shipped path refused - the app's role guard, `--set-password`, the recovery code, and a second `bootstrap` (which fails on the branch code before
 * it reaches a user). The command under test is the way back in, and the two things that make it safe are the two things tested first: it is
 * **unreachable** while an active Owner exists, and it refuses rather than loops when it cannot do its job.
 */
const ARGS: BootstrapArgs = {
  orgName: 'Repair Clinic',
  specialty: 'dentistry',
  country: 'EG',
  timezone: 'Africa/Cairo',
  currency: 'EGP',
  branchName: 'Main',
  ownerEmail: 'first-owner@repair.clinic',
  ownerFirstName: 'First',
  ownerLastName: 'Owner',
};
const PASSWORD = 'Tr0ub4dor-Strong!';
const NEW_OWNER = { ownerEmail: 'recovered@repair.clinic', ownerFirstName: 'Recovered', ownerLastName: 'Owner' };

/**
 * The clinic as the incident left it: the organisation and its branch, and no active Owner.
 *
 * The user rows are deactivated and stripped of the owner role rather than deleted, because a user row cannot be deleted once the audit trail names it -
 * `audit_logs` is immutable and its trigger refuses the cascade (`audit logs are immutable`). That is the same state for the rule that matters here:
 * `countActiveOwners` counts active rows holding `owner`, and it answers 0 either way.
 */
const clinicWithNoOwner = async () => {
  const { organization, branch } = await runBootstrap(ARGS, PASSWORD, { singleTenant: true });
  const owner = await prisma.role.findFirst({ where: { organization_id: organization.id, slug: 'owner' } });
  await prisma.userRole.deleteMany({ where: { organization_id: organization.id, role_id: owner!.id } });
  await prisma.user.updateMany({ where: { organization_id: organization.id }, data: { status: 'inactive' } });
  return { organization, branch };
};

describe('appointing an Owner on a clinic that has none (#920, #743)', () => {
  beforeEach(async () => {
    await resetDb();
    await startAudit();
  });
  afterAll(disconnectDb);

  it('refuses the moment an active Owner exists, and that is the case it is proved on', async () => {
    // The rule on its own, first, so the refusal is held even if the database path ever changes shape.
    expect(() => refuseWhenAnOwnerExists(1)).toThrow(BootstrapRefusal);
    expect(() => refuseWhenAnOwnerExists(0)).not.toThrow();

    // And through the command: a clinic installed normally has its Owner, so this must be unreachable there.
    const { organization } = await runBootstrap(ARGS, PASSWORD, { singleTenant: true });
    const before = await prisma.user.count({ where: { organization_id: organization.id } });
    await expect(appointOwnerOnExistingClinic(NEW_OWNER, PASSWORD)).rejects.toThrow(/already has an active Owner/);
    expect(await prisma.user.count({ where: { organization_id: organization.id } })).toBe(before);
  });

  it('creates the account and gives it the owner role when there is no Owner at all', async () => {
    const { organization } = await clinicWithNoOwner();
    const result = await appointOwnerOnExistingClinic(NEW_OWNER, PASSWORD);

    expect(result.outcome).toBe('created');
    expect(result.organization.id).toBe(organization.id);

    const user = await prisma.user.findFirst({ where: { organization_id: organization.id, email: NEW_OWNER.ownerEmail } });
    expect(user).not.toBeNull();
    expect(user?.status).toBe('active');
    // The role, read back from the join table rather than trusted from the return value.
    const roles = await prisma.userRole.findMany({ where: { user_id: user!.id }, select: { role: { select: { slug: true } } } });
    expect(roles.map((r) => r.role.slug)).toContain('owner');
    // And the count the setup's own question reads now answers 1, which is what stops the wizard asking for a clinic again.
    const owners = await prisma.user.count({
      where: { organization_id: organization.id, status: 'active', user_roles: { some: { role: { slug: 'owner' } } } },
    });
    expect(owners).toBe(1);
  });

  it('promotes an account that exists without the role, instead of making a second one for the same address', async () => {
    const { organization } = await clinicWithNoOwner();
    // The account is made by the command itself, then stripped back to what a staff account looks like after the role was lost - which keeps every row
    // in this case written by the product's own path instead of by hand.
    const first = await appointOwnerOnExistingClinic(NEW_OWNER, PASSWORD);
    const ownerRole = await prisma.role.findFirst({ where: { organization_id: organization.id, slug: 'owner' } });
    await prisma.userRole.deleteMany({ where: { user_id: first.user.id, role_id: ownerRole!.id } });

    const result = await appointOwnerOnExistingClinic(NEW_OWNER, PASSWORD);
    expect(result.outcome).toBe('promoted');
    expect(result.user.id).toBe(first.user.id);
    expect(await prisma.user.count({ where: { organization_id: organization.id, email: NEW_OWNER.ownerEmail } })).toBe(1);

    const roles = await prisma.userRole.findMany({ where: { user_id: first.user.id }, select: { role: { select: { slug: true } } } });
    expect(roles.map((r) => r.role.slug)).toContain('owner');
  });

  it('records what it did in the clinic\'s own audit trail, naming itself a setup repair', async () => {
    await clinicWithNoOwner();
    await appointOwnerOnExistingClinic(NEW_OWNER, PASSWORD);

    // Entries are written asynchronously through the queue (spec §17), so this waits rather than racing it.
    const entry = await waitForAudit({ entity_type: 'user', description: { contains: 'setup repair' } });
    expect(entry).not.toBeNull();
    expect(entry?.system_actor).toBe(true);
    expect(entry?.user_id).toBeNull();
    expect(entry?.action).toBe('create');
  });

  it('refuses an installation with no clinic, and a password the first Owner could not have had', async () => {
    await expect(appointOwnerOnExistingClinic(NEW_OWNER, PASSWORD)).rejects.toThrow(/holds no clinic/);

    await clinicWithNoOwner();
    await expect(appointOwnerOnExistingClinic(NEW_OWNER, 'password')).rejects.toThrow(BootstrapRefusal);
    // Nothing was written by either refusal.
    expect(await prisma.user.count({ where: { email: NEW_OWNER.ownerEmail } })).toBe(0);
  });
});
