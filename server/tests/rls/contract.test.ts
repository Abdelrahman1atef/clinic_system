import { PrismaClient } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { TEST_BYPASS_DATABASE_URL } from '../setup/env';

/**
 * 028 US1 (research R1, MVP v1.23 §25 P57–P60, SC-001): the database itself keeps clinics apart. This suite connects as
 * the application role (`DATABASE_URL` = clinic_app — no superuser, no BYPASSRLS) with an UNFILTERED client and sets the
 * transaction-local organisation by hand, exactly as `config/db.ts` does for a request.
 */
const app = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
const bypass = new PrismaClient({ datasources: { db: { url: TEST_BYPASS_DATABASE_URL } } });

const as = <T>(organizationId: string | null, fn: (tx: PrismaClient) => Promise<T>): Promise<T> =>
  app.$transaction(async (tx) => {
    if (organizationId) await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
    return fn(tx as unknown as PrismaClient);
  });

let a: SeededContext;
let b: SeededContext;

const secondOrganization = async (): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Clinic B', slug: 'clinic-b' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'B main', code: 'B-1', is_main: true } });
  return { organizationId: organization.id, branchId: branch.id } as SeededContext;
};

const patientIn = async (ctx: SeededContext, number: string) =>
  prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: number, first_name: number, last_name: 'Test', phone: '+966500000001' } });

beforeAll(async () => {
  await resetDb();
  a = await seedOrgBranchAdmin();
  b = await secondOrganization();
  const pa = await patientIn(a, 'PA-1');
  const pb = await patientIn(b, 'PB-1');
  await prisma.message.create({
    data: { branch_id: a.branchId, patient_id: pa.id, template_type: 'general', channel: 'sms', recipient: '+966500000001', body: 'a', language: 'en' },
  });
  await prisma.message.create({
    data: { branch_id: b.branchId, patient_id: pb.id, template_type: 'general', channel: 'sms', recipient: '+966500000001', body: 'b', language: 'en' },
  });
  await prisma.room.create({ data: { branch_id: b.branchId, name: 'Room B' } });
});

afterAll(async () => {
  await app.$disconnect();
  await bypass.$disconnect();
  await disconnectDb();
});

describe('row-level security contract (clinic_app)', () => {
  it('connects as a role that cannot bypass the policies', async () => {
    const [role] = await app.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean; current_user: string }[]>`
      SELECT r.rolsuper, r.rolbypassrls, current_user FROM pg_roles r WHERE r.rolname = current_user`;
    expect(role).toMatchObject({ rolsuper: false, rolbypassrls: false, current_user: 'clinic_app' });
  });

  it("an unfiltered read in B's context returns only B's rows", async () => {
    const patients = await as(b.organizationId, (tx) => tx.patient.findMany());
    expect(patients.map((p) => p.patient_number)).toEqual(['PB-1']);
    const messages = await as(b.organizationId, (tx) => tx.message.findMany());
    expect(messages).toHaveLength(1);
    expect(messages[0].body).toBe('b');
    const rooms = await as(a.organizationId, (tx) => tx.room.findMany());
    expect(rooms).toHaveLength(0);
  });

  it('a child table without a parent filter is scoped too (messages, rooms, sites)', async () => {
    expect(await as(a.organizationId, (tx) => tx.message.count())).toBe(1);
    expect(await as(b.organizationId, (tx) => tx.room.count())).toBe(1);
    expect(await as(a.organizationId, (tx) => tx.perioSite.count())).toBe(0);
  });

  it("refuses a write that carries another organisation's id", async () => {
    await expect(
      as(b.organizationId, (tx) => tx.room.create({ data: { branch_id: b.branchId, organization_id: a.organizationId, name: 'Smuggled' } }))
    ).rejects.toThrow(/row-level security|permission denied|violates/i);
    await expect(
      as(b.organizationId, (tx) => tx.$executeRaw`UPDATE rooms SET organization_id = ${a.organizationId}::uuid`)
    ).rejects.toThrow(/row-level security|violates/i);
  });

  it("cannot update or delete another organisation's rows (they are invisible)", async () => {
    const updated = await as(b.organizationId, (tx) => tx.patient.updateMany({ data: { first_name: 'Hacked' } }));
    expect(updated.count).toBe(1);
    expect((await prisma.patient.findFirst({ where: { patient_number: 'PA-1' } }))?.first_name).toBe('PA-1');
    const removed = await as(a.organizationId, (tx) => tx.room.deleteMany());
    expect(removed.count).toBe(0);
  });

  it('no organisation set → zero rows, no error', async () => {
    expect(await as(null, (tx) => tx.patient.count())).toBe(0);
    expect(await as(null, (tx) => tx.organization.count())).toBe(0);
  });

  // Finish plan B3 (audit C1-13, MVP §25 P59): with no organisation set a write is refused too, not only a read hidden.
  it('no organisation set → every kind of write is refused', async () => {
    await expect(as(null, (tx) => tx.room.create({ data: { branch_id: a.branchId, organization_id: a.organizationId, name: 'No setting' } }))).rejects.toThrow(/row-level security|violates|permission denied/i);
    await expect(as(null, (tx) => tx.patient.create({ data: { branch_id: a.branchId, organization_id: a.organizationId, patient_number: 'PX-1', first_name: 'X', last_name: 'Y', phone: '+966500009999' } }))).rejects.toThrow(/row-level security|violates|permission denied/i);
    expect((await as(null, (tx) => tx.patient.updateMany({ data: { first_name: 'Nobody' } }))).count).toBe(0);
    expect((await as(null, (tx) => tx.room.deleteMany())).count).toBe(0);
    expect((await prisma.patient.findFirst({ where: { patient_number: 'PA-1' } }))?.first_name).toBe('PA-1');
    expect(await prisma.room.count({ where: { name: 'No setting' } })).toBe(0);
  });

  it('a pooled connection reused A → (nothing) → B leaks nothing', async () => {
    const single = new PrismaClient({ datasources: { db: { url: `${process.env.DATABASE_URL}&connection_limit=1` } } });
    try {
      const run = <T>(organizationId: string | null, fn: (tx: PrismaClient) => Promise<T>) =>
        single.$transaction(async (tx) => {
          if (organizationId) await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
          return fn(tx as unknown as PrismaClient);
        });
      expect((await run(a.organizationId, (tx) => tx.patient.findMany())).map((p) => p.patient_number)).toEqual(['PA-1']);
      expect(await run(null, (tx) => tx.patient.findMany())).toHaveLength(0);
      expect((await run(b.organizationId, (tx) => tx.patient.findMany())).map((p) => p.patient_number)).toEqual(['PB-1']);
    } finally {
      await single.$disconnect();
    }
  });

  it('a column default fills organization_id from the transaction, so a create need not send it', async () => {
    const room = await as(b.organizationId, (tx) => tx.room.create({ data: { branch_id: b.branchId, name: 'Defaulted' } }));
    expect(room.organization_id).toBe(b.organizationId);
  });

  it('the bypass role sees every organisation', async () => {
    expect(await bypass.patient.count()).toBe(2);
    expect(await bypass.organization.count()).toBe(2);
  });

  it('the application role cannot switch the policies off', async () => {
    // `row_security = off` does not bypass for this role: the query is refused outright instead of returning rows.
    await expect(
      app.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL row_security = off');
        return tx.patient.count();
      })
    ).rejects.toThrow(/row-level security policy/i);
    await expect(app.$executeRawUnsafe('ALTER TABLE patients DISABLE ROW LEVEL SECURITY')).rejects.toThrow(/must be owner/i);
  });
});
