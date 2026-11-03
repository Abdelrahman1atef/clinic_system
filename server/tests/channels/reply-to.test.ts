import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import * as channelRepository from '../../src/modules/channel/channel.repository';

/** E1 (audit C6-09): a patient's reply to an e-mail sent through the platform's own sender goes to the clinic, not to a no-reply mailbox. */
describe('organizationReplyTo', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('is null while no branch has an e-mail', async () => {
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { email: null } });
    expect(await channelRepository.organizationReplyTo(ctx.organizationId)).toBeNull();
  });

  it('is the main branch\'s e-mail', async () => {
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { email: ' front.desk@clinic.example ', is_main: true } });
    await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Second', code: 'SEC', is_main: false, email: 'second@clinic.example' } });
    expect(await channelRepository.organizationReplyTo(ctx.organizationId)).toBe('front.desk@clinic.example');
  });

  it('falls back to another active branch when the main one has none, and ignores inactive branches', async () => {
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { email: null } });
    expect(await channelRepository.organizationReplyTo(ctx.organizationId)).toBe('second@clinic.example');
    await prisma.branch.updateMany({ where: { code: 'SEC' }, data: { status: 'inactive' } });
    expect(await channelRepository.organizationReplyTo(ctx.organizationId)).toBeNull();
  });
});
