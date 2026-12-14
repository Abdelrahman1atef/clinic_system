import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, today, type CycleContext } from '../cycle/fixtures';
import { seedAttribution } from './fixtures';

interface DoctorRow {
  provider: { id: string; name: string; name_ar: string | null; is_active: boolean };
  visits: number;
  billed: string;
  credit_notes: string;
  net_billed: string;
  collected_patients: string;
  per_visit: string | null;
}
interface ByDoctor {
  scope: string;
  filters: { from: string; to: string; provider_id: string | null };
  rows: DoctorRow[];
  not_linked: { billed: string; credit_notes: string; net_billed: string; collected_patients: string } | null;
  insurers: { collected: string } | null;
  totals: { visits: number; billed: string; credit_notes: string; net_billed: string; collected_patients: string; collected: string };
}

const cents = (value: string) => Math.round(Number(value) * 100);
const sumOf = (values: string[]) => (values.reduce((total, v) => total + cents(v), 0) / 100).toFixed(2);

/**
 * 025 US2 scenario 4 (FR-011; MVP v1.20 §15 rule 6, definition *Attribution*; §21 Reporting #7; SC-003): revenue by
 * doctor — visit invoices use their immutable episode financial-provider snapshot, a plan invoice to the plan's provider, any other
 * invoice to *Not linked to a provider*, insurer payments to *Insurance companies*; completed visits and net billed per
 * visit; every active provider listed (zeros allowed) and an inactive one only with figures; the rows with the two
 * reconciling rows add up to the revenue report to the cent.
 */
describe('GET /reports/revenue/by-doctor', () => {
  let ctx: CycleContext;
  let seeded: Awaited<ReturnType<typeof seedAttribution>>;
  let period: string;

  const get = (token: string, query = '') => request(app).get(`/api/v1/reports/revenue/by-doctor?${period}${query}`).set(bearer(token));
  const read = async (token: string, query = '') => {
    const res = await get(token, query);
    expect(res.status).toBe(200);
    return res.body.data as ByDoctor;
  };
  const rowOf = (data: ByDoctor, id: string) => data.rows.find((r) => r.provider.id === id);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    seeded = await seedAttribution(app, ctx);
    period = `from=${today()}&to=${today()}`;
  });
  afterAll(disconnectDb);

  it('attributes visit invoices to the immutable episode financial provider and plan invoices to the plan provider (§21 Reporting #7)', async () => {
    const data = await read(ctx.ownerToken);
    expect(rowOf(data, ctx.doctor.id)).toEqual({
      provider: { id: ctx.doctor.id, name: 'doctor User', name_ar: 'دينا الطبيبة', is_active: true },
      visits: 2, billed: '345.00', credit_notes: '23.00', net_billed: '322.00', collected_patients: '100.00', per_visit: '161.00',
    });
    // Responsibility transferred to Dr B while open; the visit invoice keeps its original financial-provider snapshot (Dr A).
    expect(rowOf(data, ctx.otherDoctor.id)).toEqual({
      provider: { id: ctx.otherDoctor.id, name: 'doctor2 User', name_ar: null, is_active: true },
      visits: 1, billed: '230.00', credit_notes: '0.00', net_billed: '230.00', collected_patients: '100.00', per_visit: '230.00',
    });
  });

  it('puts the manual invoice in Not linked and the insurer payments in Insurance companies', async () => {
    const data = await read(ctx.ownerToken);
    expect(data.not_linked).toEqual({ billed: '57.50', credit_notes: '0.00', net_billed: '57.50', collected_patients: '57.50' });
    expect(data.insurers).toEqual({ collected: '300.00' });
  });

  it('lists every active provider (zeros allowed) and an inactive one only with figures, by net billed', async () => {
    const data = await read(ctx.ownerToken);
    expect(data.rows.map((r) => r.provider.id)).toEqual([ctx.doctor.id, ctx.otherDoctor.id, seeded.drC, ctx.userId]);
    expect(rowOf(data, seeded.drC)).toMatchObject({ provider: { is_active: false }, visits: 0, billed: '115.00', net_billed: '115.00', per_visit: null });
    expect(rowOf(data, ctx.userId)).toMatchObject({ provider: { name: 'Admin User', is_active: true }, visits: 0, billed: '0.00', collected_patients: '0.00', per_visit: null });
    expect(rowOf(data, seeded.drD)).toBeUndefined();
  });

  it('adds up to the revenue report to the cent (SC-003)', async () => {
    const data = await read(ctx.ownerToken);
    expect(data.totals).toEqual({ visits: 3, billed: '747.50', credit_notes: '23.00', net_billed: '724.50', collected_patients: '257.50', collected: '557.50' });
    for (const key of ['billed', 'credit_notes', 'net_billed', 'collected_patients'] as const) {
      expect(sumOf([...data.rows.map((r) => r[key]), data.not_linked![key]])).toBe(data.totals[key]);
    }
    expect(sumOf([data.totals.collected_patients, data.insurers!.collected])).toBe(data.totals.collected);
    expect(data.totals.visits).toBe(data.rows.reduce((n, r) => n + r.visits, 0));

    const revenue = (await request(app).get(`/api/v1/reports/revenue?${period}`).set(bearer(ctx.ownerToken))).body.data;
    expect(revenue.totals).toMatchObject({
      billed: data.totals.billed, credit_notes: data.totals.credit_notes, net_billed: data.totals.net_billed,
      collected_patients: data.totals.collected_patients, collected_insurers: data.insurers!.collected, collected: data.totals.collected,
    });
  });

  it('narrows to one provider: their row only, no reconciling rows', async () => {
    const data = await read(ctx.ownerToken, `&provider_id=${ctx.otherDoctor.id}`);
    expect(data.filters.provider_id).toBe(ctx.otherDoctor.id);
    expect(data.rows.map((r) => r.provider.id)).toEqual([ctx.otherDoctor.id]);
    expect(data.not_linked).toBeNull();
    expect(data.insurers).toBeNull();
    expect(data.totals).toEqual({ visits: 1, billed: '230.00', credit_notes: '0.00', net_billed: '230.00', collected_patients: '100.00', collected: '100.00' });
  });

  it('gives a doctor their own row only, refuses another provider (403), and lets the accountant read every row', async () => {
    const own = await read(ctx.doctor.token);
    expect(own.scope).toBe('summary');
    expect(own.rows.map((r) => r.provider.id)).toEqual([ctx.doctor.id]);
    expect(own.not_linked).toBeNull();
    expect(own.insurers).toBeNull();
    expect((await get(ctx.doctor.token, `&provider_id=${ctx.otherDoctor.id}`)).status).toBe(403);
    expect((await read(ctx.accountant.token)).rows).toHaveLength(4);
    expect((await get(ctx.receptionist.token)).status).toBe(403);
  });
});
