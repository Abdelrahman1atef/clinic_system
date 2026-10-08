import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { parseDate } from '../../src/shared/time';
import { dayFromToday, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';
import { seedAttribution, setIssuedAt } from './fixtures';

interface DoctorRow {
  provider: { id: string };
  billed: string;
  collected_patients: string;
}

/**
 * 025 research R3 (FR-012; MVP v1.20 §15 rule 16, §12 rule 25 as amended; SC-003): the attribution rule is written twice —
 * in SQL for the reports (`COALESCE(encounter provider, plan provider)`) and in Prisma for *My income*
 * (`shared/attribution.ts`). For every provider and period, the by-doctor row's billed and collected-from-patients equal
 * `GET /billing/provider-income`'s billed and collected — refunds and credit notes present, plan invoices included.
 */
describe('attribution parity: by-doctor rows = provider income', () => {
  let ctx: CycleContext;
  let seeded: Awaited<ReturnType<typeof seedAttribution>>;

  const get = (url: string) => request(app).get(`/api/v1/${url}`).set(bearer(ctx.ownerToken));

  const expectParity = async (from: string, to: string, expected: Record<string, { billed: string; collected: string }>) => {
    const byDoctor = await get(`reports/revenue/by-doctor?from=${from}&to=${to}&fresh=true`);
    expect(byDoctor.status).toBe(200);
    const rows = byDoctor.body.data.rows as DoctorRow[];
    for (const [providerId, figures] of Object.entries(expected)) {
      const income = await get(`billing/provider-income?provider_id=${providerId}&from=${from}&to=${to}`);
      expect(income.status).toBe(200);
      const row = rows.find((r) => r.provider.id === providerId);
      expect({ providerId, billed: row?.billed ?? '0.00', collected: row?.collected_patients ?? '0.00' }).toEqual({ providerId, ...figures });
      expect({ providerId, billed: income.body.data.billed, collected: income.body.data.collected }).toEqual({ providerId, ...figures });
    }
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    seeded = await seedAttribution(app, ctx);
  });
  afterAll(disconnectDb);

  it('agrees for every provider on the day (visit invoices, a moved visit, plan invoices, refunds, credit notes)', async () => {
    await expectParity(today(), today(), {
      [ctx.doctor.id]: { billed: '230.00', collected: '100.00' },
      [ctx.otherDoctor.id]: { billed: '345.00', collected: '100.00' },
      [seeded.drC]: { billed: '115.00', collected: '0.00' },
      [ctx.userId]: { billed: '0.00', collected: '0.00' },
    });
  });

  it('agrees when the plan invoice and its payment move to another day', async () => {
    const yesterday = dayFromToday(-1);
    await setIssuedAt(seeded.invoices.planB, yesterday, '23:45');
    await prisma.payment.update({ where: { id: seeded.planPayment }, data: { payment_date: parseDate(yesterday) } });
    await expectParity(yesterday, yesterday, {
      [ctx.otherDoctor.id]: { billed: '230.00', collected: '100.00' },
      [ctx.doctor.id]: { billed: '0.00', collected: '0.00' },
    });
    await expectParity(yesterday, today(), {
      [ctx.otherDoctor.id]: { billed: '345.00', collected: '100.00' },
      [ctx.doctor.id]: { billed: '230.00', collected: '100.00' },
      [seeded.drC]: { billed: '115.00', collected: '0.00' },
    });
    await expectParity(today(), today(), {
      [ctx.otherDoctor.id]: { billed: '115.00', collected: '0.00' },
    });
  });
});
