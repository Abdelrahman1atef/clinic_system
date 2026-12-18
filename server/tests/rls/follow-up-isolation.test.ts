import { PrismaClient } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * 054 (owner review 2026-10-31, data isolation between clinics): follow_up_entitlements and follow_up_redemptions are tenant tables
 * under forced row-level security. Connects as the application role with an UNFILTERED client and sets the organisation by hand.
 */
const app = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });

const as = <T>(organizationId: string | null, fn: (tx: PrismaClient) => Promise<T>): Promise<T> =>
  app.$transaction(async (tx) => {
    if (organizationId) await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
    return fn(tx as unknown as PrismaClient);
  });

const agreements: Record<'a' | 'b', string> = {} as never;
let a: SeededContext;
let b: SeededContext;
const rows: Record<'a' | 'b', { entitlement: string; redemption: string; appointment: string }> = {} as never;

const clinic = async (ctx: SeededContext, tag: string) => {
  const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-ISO-${tag}`, first_name: tag, last_name: 'Iso', phone: '+966500000011' } });
  const appointment = (n: number) =>
    prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patient.id, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: `APT-ISO-${tag}-${n}`,
        date: new Date('2026-11-01T00:00:00Z'), start_time: '09:00', end_time: '09:30', duration: 30, status: 'completed',
      },
    });
  const anchor = await appointment(1);
  const follow = await appointment(2);
  const entitlement = await prisma.followUpEntitlement.create({
    data: { organization_id: ctx.organizationId, patient_id: patient.id, provider_id: ctx.userId, anchor_appointment_id: anchor.id, window_days: 14, allowed_count: 1, starts_on: new Date('2026-11-01T00:00:00Z'), ends_on: new Date('2026-11-15T00:00:00Z') },
  });
  const redemption = await prisma.followUpRedemption.create({ data: { organization_id: ctx.organizationId, entitlement_id: entitlement.id, appointment_id: follow.id, sequence: 1 } });
  return { entitlement: entitlement.id, redemption: redemption.id, appointment: follow.id };
};

beforeAll(async () => {
  await resetDb();
  a = await seedOrgBranchAdmin();
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Clinic B', slug: 'clinic-b' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'B main', code: 'B-1', is_main: true } });
  const user = await prisma.user.create({
    data: { organization_id: organization.id, branch_id: branch.id, email: 'b-doctor@example.test', password_hash: 'x', first_name: 'B', last_name: 'Doctor' },
  });
  b = { organizationId: organization.id, branchId: branch.id, userId: user.id } as SeededContext;
  rows.a = await clinic(a, 'A');
  rows.b = await clinic(b, 'B');
  for (const [key, ctx] of [['a', a], ['b', b]] as const) {
    const patient = await prisma.patient.findFirstOrThrow({ where: { patient_number: `P-ISO-${key.toUpperCase()}` } });
    const plan = await prisma.treatmentPlan.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, patient_id: patient.id, provider_id: ctx.userId, plan_number: `TP-ISO-${key}`, title: 'Plan' } });
    agreements[key] = (await prisma.planAgreement.create({ data: { organization_id: ctx.organizationId, treatment_plan_id: plan.id, version: 1, pricing_mode: 'per_session', agreed_total: 100, currency: 'SAR', vat_snapshot: {} } })).id;
  }
});

afterAll(async () => {
  await app.$disconnect();
  await disconnectDb();
});

describe('follow-up records: isolation between clinics (054)', () => {
  it("an unfiltered read in one clinic's context returns only its own entitlements and redemptions", async () => {
    expect((await as(a.organizationId, (tx) => tx.followUpEntitlement.findMany())).map((r) => r.id)).toEqual([rows.a.entitlement]);
    expect((await as(b.organizationId, (tx) => tx.followUpEntitlement.findMany())).map((r) => r.id)).toEqual([rows.b.entitlement]);
    expect((await as(a.organizationId, (tx) => tx.followUpRedemption.findMany())).map((r) => r.id)).toEqual([rows.a.redemption]);
    expect((await as(b.organizationId, (tx) => tx.followUpRedemption.findMany())).map((r) => r.id)).toEqual([rows.b.redemption]);
  });

  it('no organisation set: zero rows, no error', async () => {
    expect(await as(null, (tx) => tx.followUpEntitlement.count())).toBe(0);
    expect(await as(null, (tx) => tx.followUpRedemption.count())).toBe(0);
  });

  it("refuses a write that carries another clinic's id", async () => {
    await expect(
      as(b.organizationId, (tx) => tx.followUpRedemption.create({ data: { organization_id: a.organizationId, entitlement_id: rows.b.entitlement, appointment_id: rows.b.appointment, sequence: 9 } }))
    ).rejects.toThrow(/row-level security|violates|permission denied/i);
  });

  it("cannot update or delete another clinic's records (they are invisible)", async () => {
    expect((await as(b.organizationId, (tx) => tx.followUpEntitlement.updateMany({ data: { closed_reason: 'hacked' } }))).count).toBe(1);
    expect((await prisma.followUpEntitlement.findUniqueOrThrow({ where: { id: rows.a.entitlement } })).closed_reason).toBeNull();
    expect((await as(b.organizationId, (tx) => tx.followUpRedemption.deleteMany({ where: { id: rows.a.redemption } }))).count).toBe(0);
  });

  it('a column default fills organization_id from the transaction', async () => {
    const extra = await prisma.appointment.create({
      data: {
        branch_id: b.branchId, patient_id: (await prisma.patient.findFirstOrThrow({ where: { patient_number: 'P-ISO-B' } })).id, provider_id: b.userId, created_by: b.userId,
        appointment_number: 'APT-ISO-B-3', date: new Date('2026-11-02T00:00:00Z'), start_time: '10:00', end_time: '10:30', duration: 30, status: 'completed',
      },
    });
    const made = await as(b.organizationId, (tx) => tx.followUpRedemption.create({ data: { entitlement_id: rows.b.entitlement, appointment_id: extra.id, sequence: 2 } }));
    expect(made.organization_id).toBe(b.organizationId);
  });
  it('plan_agreements (057): each clinic reads only its own agreement, writes only as itself and cannot touch the other one', async () => {
    expect((await as(a.organizationId, (tx) => tx.planAgreement.findMany())).map((r) => r.id)).toEqual([agreements.a]);
    expect((await as(b.organizationId, (tx) => tx.planAgreement.findMany())).map((r) => r.id)).toEqual([agreements.b]);
    expect(await as(null, (tx) => tx.planAgreement.count())).toBe(0);
    expect((await as(b.organizationId, (tx) => tx.planAgreement.updateMany({ data: { reason: 'hacked' } }))).count).toBe(1);
    expect((await prisma.planAgreement.findUniqueOrThrow({ where: { id: agreements.a } })).reason).toBeNull();
    expect((await as(b.organizationId, (tx) => tx.planAgreement.deleteMany({ where: { id: agreements.a } }))).count).toBe(0);
    await expect(
      as(b.organizationId, (tx) => tx.planAgreement.create({ data: { organization_id: a.organizationId, treatment_plan_id: agreements.b, version: 2, pricing_mode: 'per_session', agreed_total: 1, currency: 'SAR', vat_snapshot: {} } }))
    ).rejects.toThrow(/row-level security|violates|permission denied|Foreign key/i);
  });
});
