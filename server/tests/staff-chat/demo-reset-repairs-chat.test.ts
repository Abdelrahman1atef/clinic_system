import bcrypt from 'bcryptjs';
import { ensureOrganizationAndStaff, runDemoClinic } from '../../src/cli/demo-clinic';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit } from '../setup/audit';
import { provisionRoles, setUpBilling, ADMIN_PASSWORD } from '../setup/auth';

/**
 * #101, the half the first test could not see (reached directly because #108 blocks the command's own reset path): `enableStaffChat` is called on the `--reset` path as well as the create path, and
 * a test that starts from an empty database only ever takes the create path - deleting the reset call left everything green.
 *
 * It also pins the scoping: the repair touches the demo organisation and the users whose address is on the demo domain, and a
 * second clinic with a member of its own must come out of it still switched off. The reviewer read that scoping in the code; this
 * is the case that fails if it ever stops holding.
 */
const PASSWORD = 'Dem0-Clinic-Strong!';

describe('the reset path repairs an old demo and leaves another clinic alone (#101)', () => {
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

    // The reset path, called the way the command calls it for an organisation that already exists. The command itself cannot get
    // here: #108 records that `resetDemoContent` refuses a demo carrying the assignment history the seed itself writes, and that
    // table is append-only, so a test cannot clear the way in either. The function under test is the one the reset path runs
    // before any of that, which is where the staff-chat repair lives.
    await ensureOrganizationAndStaff(PASSWORD);

    expect((await prisma.organization.findUniqueOrThrow({ where: { id: demoOrgId }, select: { staff_chat_enabled: true } })).staff_chat_enabled).toBe(true);
    expect(await prisma.user.count({ where: { organization_id: demoOrgId, staff_chat_enabled: false } })).toBe(0);

    // The other clinic is not the demo's to change, and neither is its member.
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: otherOrgId }, select: { staff_chat_enabled: true } })).staff_chat_enabled).toBe(false);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: otherUserId }, select: { staff_chat_enabled: true } })).staff_chat_enabled).toBe(false);
  }, 240000);
});
