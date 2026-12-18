import bcrypt from 'bcryptjs';
import { ensureOrganizationAndStaff, runDemoClinic } from '../../src/cli/demo-clinic';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit } from '../setup/audit';
import { provisionRoles, setUpBilling, ADMIN_PASSWORD } from '../setup/auth';

/**
 * #101, the half the first test could not see (reached directly because #108 blocks the command's own reset path): `enableStaffChat`
 * is called on the `--reset` path as well as the create path, and a test that starts from an empty database only ever takes the
 * create path - deleting the reset call left everything green.
 *
 * It also pins both halves of the scoping the repair is written with: the demo organisation, and the addresses on the demo domain.
 * A second clinic with a member of its own must come out of it switched off, and so must a real person invited into the demo clinic -
 * an account inside the demo organisation whose address is not the demo's. That second one is what the address filter exists for;
 * with only the organisation filter pinned, deleting the address filter left every assertion green.
 */
const PASSWORD = 'Dem0-Clinic-Strong!';

describe('the reset path repairs an old demo and leaves another clinic alone (#101)', () => {
  let demoOrgId: string;
  let otherOrgId: string;
  let otherUserId: string;
  let invitedUserId: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    const demo = await runDemoClinic({ size: 'small', password: PASSWORD });
    demoOrgId = demo.organization_id;

    // A second clinic, with one member of its own and chat left off - the default a real clinic starts from.
    const other = await prisma.organization.create({
      data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'owner@other.test', phone: '+966500000003', ...setUpBilling() },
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

    // A real person invited into the demo clinic: inside the demo organisation, on their own address. The repair turns the demo's
    // staff on by address as well as by organisation, and this is the account that filter exists for - a demo clinic handed to a real
    // person must not switch their chat on behind their back.
    const demoBranch = await prisma.branch.findFirstOrThrow({ where: { organization_id: demoOrgId }, select: { id: true } });
    const demoRole = await prisma.role.findFirstOrThrow({ where: { organization_id: demoOrgId, slug: 'receptionist' }, select: { id: true } });
    const invited = await prisma.user.create({
      data: {
        organization_id: demoOrgId,
        branch_id: demoBranch.id,
        email: 'invited.person@example.test',
        password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Invited',
        last_name: 'Person',
        user_roles: { create: [{ role_id: demoRole.id }] },
      },
    });
    invitedUserId = invited.id;
  }, 240000);

  afterAll(async () => {
    await disconnectDb();
  });

  it('turns the demo back on and leaves the other clinic off', async () => {
    // An old demo, the way the seed left one before the fix.
    await prisma.organization.update({ where: { id: demoOrgId }, data: { staff_chat_enabled: false } });
    await prisma.user.updateMany({ where: { organization_id: demoOrgId }, data: { staff_chat_enabled: false } });
    expect(await prisma.user.count({ where: { organization_id: demoOrgId, staff_chat_enabled: true } })).toBe(0);

    // The reset path's first step, called the way the command calls it for an organisation that already exists. #108 used to keep this
    // from going through the command at all (the reset refused a demo carrying the seed's own assignment history); that is fixed - the
    // reset clears the history and refuses outside the test database - but this test targets the repair inside `ensureOrganizationAndStaff`,
    // so it calls the function directly rather than rebuilding the whole demo to reach it.
    await ensureOrganizationAndStaff(PASSWORD);

    expect((await prisma.organization.findUniqueOrThrow({ where: { id: demoOrgId }, select: { staff_chat_enabled: true } })).staff_chat_enabled).toBe(true);
    expect(await prisma.user.count({ where: { organization_id: demoOrgId, email: { endsWith: '@demo.clinic.test' }, staff_chat_enabled: false } })).toBe(0);

    // The other clinic is not the demo's to change, and neither is its member.
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: otherOrgId }, select: { staff_chat_enabled: true } })).staff_chat_enabled).toBe(false);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: otherUserId }, select: { staff_chat_enabled: true } })).staff_chat_enabled).toBe(false);
    // And the same inside the demo organisation: the repair is the demo staff's, not every account that happens to live there.
    expect((await prisma.user.findUniqueOrThrow({ where: { id: invitedUserId }, select: { staff_chat_enabled: true } })).staff_chat_enabled).toBe(false);
  }, 240000);
});
