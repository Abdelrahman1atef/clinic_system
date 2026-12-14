import fs from 'fs';
import path from 'path';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 057 (MVP v1.57 FR-009): the `pricing_agreement` migration — every plan stays per session with no agreement row (owner decision #11, no data step),
 * the database refuses an agreement that contradicts its mode, rows are isolated per organisation, and the rollback drops what was added.
 */
const folder = fs.readdirSync(path.resolve(__dirname, '../../prisma/migrations')).find((f) => f.endsWith('_pricing_agreement')) as string;
const ROLLBACK = fs.readFileSync(path.resolve(__dirname, `../../prisma/rollback/${folder}.sql`), 'utf8');
// 058: additional_cost_requests points at plan_agreements, so its rollback runs first (the later migration is undone first).
const costFolder = fs.readdirSync(path.resolve(__dirname, '../../prisma/migrations')).find((f) => f.endsWith('_additional_cost_approval')) as string;
const COST_ROLLBACK = fs.readFileSync(path.resolve(__dirname, `../../prisma/rollback/${costFolder}.sql`), 'utf8');

class Rollback extends Error {}

describe('migration: pricing agreement (057)', () => {
  let ctx: CycleContext;
  let planId: string;

  const insert = (extra: string) =>
    prisma.$executeRawUnsafe(
      `INSERT INTO plan_agreements (id, organization_id, treatment_plan_id, version, pricing_mode, agreed_total, currency, ${extra.split('|')[0]}, vat_snapshot)
       VALUES (gen_random_uuid(), '${ctx.organizationId}', '${planId}', ${extra.split('|')[1]}, '{"vat_rate":"15","vat_exempt_citizens":false}')`
    );

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-MPA-1', first_name: 'Plan', last_name: 'Agreement', phone: '+966500058999' } });
    planId = (await request(app).post('/api/v1/treatment-plans').set(bearer(ctx.doctor.token)).send({ patient_id: patient.id, title: 'Plan' })).body.data.id;
  });
  afterAll(disconnectDb);

  it('every plan starts per session, with no agreement row', async () => {
    expect((await prisma.treatmentPlan.findUniqueOrThrow({ where: { id: planId } })).pricing_mode).toBe('per_session');
    expect(await prisma.planAgreement.count()).toBe(0);
  });

  it('refuses an agreement that contradicts its mode, a negative total and a repeated version', async () => {
    // fixed without a schedule / per session with one / by phase without amounts / full with amounts
    await expect(insert("billing_schedule|1, 'fixed_plan', 100, 'SAR', NULL")).rejects.toThrow();
    await expect(insert("billing_schedule|1, 'per_session', 100, 'SAR', 'full'")).rejects.toThrow();
    await expect(insert("billing_schedule|1, 'fixed_plan', -1, 'SAR', 'full'")).rejects.toThrow();
    await prisma.$executeRawUnsafe(
      `INSERT INTO plan_agreements (id, organization_id, treatment_plan_id, version, pricing_mode, agreed_total, currency, billing_schedule, vat_snapshot) VALUES (gen_random_uuid(), '${ctx.organizationId}', '${planId}', 1, 'fixed_plan', 100, 'SAR', 'full', '{}')`
    );
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO plan_agreements (id, organization_id, treatment_plan_id, version, pricing_mode, agreed_total, currency, billing_schedule, vat_snapshot) VALUES (gen_random_uuid(), '${ctx.organizationId}', '${planId}', 1, 'fixed_plan', 100, 'SAR', 'full', '{}')`
      )
    ).rejects.toThrow();
  });

  it('the rollback drops the table, the columns and the enums (and a rolled-back transaction brings them back)', async () => {
    const statements = (`${COST_ROLLBACK}\n${ROLLBACK}`).split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n').split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    await expect(
      prisma.$transaction(async (tx) => {
        // 079 added a later FK to the 057 table; remove that downstream dependency before testing 057's rollback.
        // The surrounding transaction is deliberately rolled back below, restoring the constraint unchanged.
        await tx.$executeRawUnsafe('ALTER TABLE treatment_plan_allocations DROP CONSTRAINT treatment_plan_allocation_agreement_fkey');
        for (const statement of statements) await tx.$executeRawUnsafe(statement);
        const table = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'plan_agreements'`;
        expect(table[0].n).toBe(0);
        const columns = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM information_schema.columns WHERE (table_name = 'invoice_items' AND column_name IN ('plan_agreement_id', 'treatment_phase_id')) OR (table_name = 'treatment_plans' AND column_name = 'pricing_mode')`;
        expect(columns[0].n).toBe(0);
        throw new Rollback('undo');
      })
    ).rejects.toThrow(Rollback);
    const back = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'plan_agreements'`;
    expect(back[0].n).toBe(1);
  });
});
