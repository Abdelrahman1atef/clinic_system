import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { invoiceAttributionReport } from '../../src/cli/invoice-attribution-check';
import { parseDate } from '../../src/shared/time';
import { dayFromToday, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';
import { readCsv, seedAttribution, setIssuedAt } from './fixtures';

interface DoctorRow {
  provider: { id: string; name: string };
  billed: string;
  collected_patients: string;
}

/**
 * 025 research R3 (FR-012; MVP v1.20 §15 rule 16, §12 rule 25 as amended; SC-003): the attribution rule is written twice —
 * in SQL for the reports and in Prisma for *My income* (including the episode's immutable financial-provider snapshot)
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
    const byDoctorCsv = await readCsv(app, ctx.ownerToken, `reports/revenue/by-doctor?from=${from}&to=${to}&format=csv`);
    expect(byDoctorCsv.status).toBe(200);
    expect(byDoctorCsv.rows[0]).toEqual(['provider', 'visits', 'billed', 'credit_notes', 'net_billed', 'collected_patients', 'per_visit']
      .map((key) => msg(`reports.csv.${key}`, 'en')));
    for (const [providerId, figures] of Object.entries(expected)) {
      const income = await get(`billing/provider-income?provider_id=${providerId}&from=${from}&to=${to}`);
      expect(income.status).toBe(200);
      const row = rows.find((r) => r.provider.id === providerId);
      expect({ providerId, billed: row?.billed ?? '0.00', collected: row?.collected_patients ?? '0.00' }).toEqual({ providerId, ...figures });
      expect({ providerId, billed: income.body.data.billed, collected: income.body.data.collected }).toEqual({ providerId, ...figures });
      const exported = row && byDoctorCsv.rows.find((csvRow) => csvRow[0] === row.provider.name);
      expect({ providerId, billed: exported?.[2] ?? '0.00', collected: exported?.[5] ?? '0.00' }).toEqual({ providerId, ...figures });
      const scopedQuery = `from=${from}&to=${to}&provider_id=${providerId}`;
      const scopedJson = await get(`reports/revenue/by-doctor?${scopedQuery}&fresh=true`);
      expect(scopedJson.status).toBe(200);
      const scopedRows = scopedJson.body.data.rows as DoctorRow[];
      expect(scopedRows).toHaveLength(1);
      expect(scopedRows[0]).toMatchObject({ provider: { id: providerId }, billed: figures.billed, collected_patients: figures.collected });
      const scopedCsv = await readCsv(app, ctx.ownerToken, `reports/revenue/by-doctor?${scopedQuery}&format=csv`);
      expect(scopedCsv.status).toBe(200);
      const scopedExport = scopedCsv.rows.find((csvRow) => csvRow[0] === scopedRows[0].provider.name);
      expect({ billed: scopedExport?.[2], collected: scopedExport?.[5] }).toEqual({ billed: figures.billed, collected: figures.collected });
    }
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    seeded = await seedAttribution(app, ctx);
  });
  afterAll(disconnectDb);

  it('agrees for every provider on the day (visit invoices, a moved visit, plan invoices, refunds, credit notes)', async () => {
    const attribution = await invoiceAttributionReport(prisma);
    const fixtureInvoiceIds = Object.values(seeded.invoices).sort();
    const invoices = await prisma.invoice.findMany({
      where: { id: { in: fixtureInvoiceIds } },
      include: {
        organization: { select: { currency: true } },
        encounter: { select: { provider_id: true } },
        treatment_plan: { select: { provider_id: true } },
        appointment: { select: { provider_id: true } },
        payments: { where: { status: 'completed' }, select: { kind: true, amount: true } },
      },
    });
    const milliunits = (value: string | number) => Math.round(Number(value) * 1000);
    for (const basis of ['legacy_parent', 'recorded_snapshot'] as const) {
      const basisGroups = attribution.groups.filter((group) => group.basis === basis);
      const groupedInvoiceIds = basisGroups.flatMap((group) => group.invoice_ids).sort();
      expect(groupedInvoiceIds).toEqual(fixtureInvoiceIds);
      for (const group of basisGroups) {
        const groupedInvoices = invoices.filter((invoice) => group.invoice_ids.includes(invoice.id));
        expect(group.invoice_count).toBe(groupedInvoices.length);
        expect(group.organization_id).toBe(ctx.organizationId);
        expect(group.branch_id).toBe(ctx.branchId);
        expect(groupedInvoices.every((invoice) => invoice.patient_id === group.patient_id && invoice.organization.currency === group.currency)).toBe(true);
        const billed = groupedInvoices.reduce((sum, invoice) => sum + milliunits(invoice.patient_total.toString()) + milliunits(invoice.insurer_total.toString()), 0);
        const credited = groupedInvoices.reduce((sum, invoice) => sum + milliunits(invoice.credit_patient.toString()) + milliunits(invoice.credit_insurer.toString()), 0);
        const collected = groupedInvoices.reduce((sum, invoice) => sum + invoice.payments.filter((payment) => payment.kind === 'payment')
          .reduce((amount, payment) => amount + milliunits(payment.amount.toString()), 0), 0);
        const refunded = groupedInvoices.reduce((sum, invoice) => sum + invoice.payments.filter((payment) => payment.kind === 'refund')
          .reduce((amount, payment) => amount + milliunits(payment.amount.toString()), 0), 0);
        expect(milliunits(group.billed_total)).toBe(billed);
        expect(milliunits(group.credited_total)).toBe(credited);
        expect(milliunits(group.collected_total)).toBe(collected);
        expect(milliunits(group.refunded_total)).toBe(refunded);
        for (const invoice of groupedInvoices) {
          const parentProviderId = invoice.encounter?.provider_id ?? invoice.treatment_plan?.provider_id ?? invoice.appointment?.provider_id ?? null;
          const providerId = basis === 'recorded_snapshot' && invoice.financial_provider_source !== null
            ? invoice.financial_provider_id : parentProviderId;
          expect(group.provider_id).toBe(providerId);
        }
      }
    }
    const manualGroups = attribution.groups.filter((group) => group.invoice_ids.includes(seeded.invoices.manual));
    expect(manualGroups).toHaveLength(2);
    expect(manualGroups.every((group) => group.provider_id === null)).toBe(true);
    const movedMismatch = attribution.mismatches.find((row) => row.invoice_id === seeded.invoices.moved);
    expect(attribution.parity).toBe(false);
    expect(movedMismatch).toMatchObject({
      legacy_provider_id: ctx.otherDoctor.id,
      snapshot_provider_id: ctx.doctor.id,
    });
    expect(attribution.groups.some((group) => group.basis === 'legacy_parent' && group.invoice_ids.includes(seeded.invoices.moved))).toBe(true);
    expect(attribution.groups.some((group) => group.basis === 'recorded_snapshot' && group.invoice_ids.includes(seeded.invoices.moved))).toBe(true);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: seeded.invoices.moved } })).financial_provider_id).toBe(ctx.doctor.id);
    await expectParity(today(), today(), {
      [ctx.doctor.id]: { billed: '345.00', collected: '100.00' },
      [ctx.otherDoctor.id]: { billed: '230.00', collected: '100.00' },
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
      [ctx.otherDoctor.id]: { billed: '230.00', collected: '100.00' },
      [ctx.doctor.id]: { billed: '345.00', collected: '100.00' },
      [seeded.drC]: { billed: '115.00', collected: '0.00' },
    });
    await expectParity(today(), today(), {
      [ctx.otherDoctor.id]: { billed: '0.00', collected: '0.00' },
      [seeded.drC]: { billed: '115.00', collected: '0.00' },
    });
  });
});
