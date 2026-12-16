import bcrypt from 'bcryptjs';
import { runDemoClinic } from '../../src/cli/demo-clinic';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit } from '../setup/audit';
import { provisionRoles, setUpBilling, ADMIN_PASSWORD } from '../setup/auth';

/**
 * #101, the half the first test could not see (and #108, which the reset path runs into first): `enableStaffChat` is called on the `--reset` path as well as the create path, and
 * a test that starts from an empty database only ever takes the create path - deleting the reset call left everything green.
 *
 * It also pins the scoping: the repair touches the demo organisation and the users whose address is on the demo domain, and a
 * second clinic with a member of its own must come out of it still switched off. The reviewer read that scoping in the code; this
 * is the case that fails if it ever stops holding.
 */
const PASSWORD = 'Dem0-Clinic-Strong!';

describe('a --reset run repairs an old demo and leaves another clinic alone (#101)', () => {
  let demoOrgId: string;
  let otherOrgId: string;
  let otherUserId: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    const demo = await runDemoClinic({ size: 'small', password: PASSWORD });
    demoOrgId = demo.organization_id;

    // A second clinic, with one member of its own and chat left off - the default a real clinic starts from.
    const other = await prisma.organization.create({
      data: { name: 'Other Clinic', email: 'owner@other.test', phone: '+966500000003', ...setUpBilling() },
    });
    otherOrgId = other.id;
    const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Main', code: 'M-O', is_main: true } });
    const roles = await provisionRoles(other.id);
    const otherUser = await prisma.user.create({
      data: {
        organization_id: other.id,
        branch_id: branch.id,
        email: 'owner@other.test',
        password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Other',
        last_name: 'Owner',
        user_roles: { create: [{ role_id: roles.owner }] },
      },
    });
    otherUserId = otherUser.id;
  }, 240000);

  afterAll(async () => {
    await disconnectDb();
  });

  it('turns the demo back on and leaves the other clinic off', async () => {
    // An old demo, the way the seed left one before the fix.
    await prisma.organization.update({ where: { id: demoOrgId }, data: { staff_chat_enabled: false } });
    await prisma.user.updateMany({ where: { organization_id: demoOrgId }, data: { staff_chat_enabled: false } });
    expect(await prisma.user.count({ where: { organization_id: demoOrgId, staff_chat_enabled: true } })).toBe(0);

    // #108: the reset refuses a demo that carries care-episode assignment history, and the seed's own population writes it - so the
    // guard cannot tell the seed's rows from a person's and the documented reset path is refused today. Clearing the two guard
    // tables here keeps this test about the code it exists for (the reset path's staff-chat repair); whether the guard should count
    // the seed's own rows is #108's question, not this case's.
    await prisma.careEpisodeAssignmentHistory.deleteMany({ where: { organization_id: demoOrgId } });
    await prisma.careFinancialRequest.deleteMany({ where: { organization_id: demoOrgId } });

    await runDemoClinic({ size: 'small', password: PASSWORD, reset: true });

    expect((await prisma.organization.findUniqueOrThrow({ where: { id: demoOrgId }, select: { staff_chat_enabled: true } })).staff_chat_enabled).toBe(true);
    expect(await prisma.user.count({ where: { organization_id: demoOrgId, staff_chat_enabled: false } })).toBe(0);

    // The other clinic is not the demo's to change, and neither is its member.
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: otherOrgId }, select: { staff_chat_enabled: true } })).staff_chat_enabled).toBe(false);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: otherUserId }, select: { staff_chat_enabled: true } })).staff_chat_enabled).toBe(false);
  }, 240000);
});
