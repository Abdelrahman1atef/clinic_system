import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { INITIAL_PIH } from '../../src/shared/einvoicing';

/**
 * 063 US2 (spec FR-009, FR-010, SC-003; plan "locking order"): many invoices issued at the same moment by two desks - invoices for different patients - end
 * up on ONE chain with consecutive counters and each previous-hash equal to the hash before it: no fork, no duplicate, no gap. A refused issue leaves no gap.
 */
describe('clinic e-invoicing: the chain under concurrency (063)', () => {
  let ctx: CycleContext;
  let second: string;
  const N = 24;
  const TAX = {
    vat_number: '399999999900003', legal_name: 'عيادة الاختبار', legal_name_en: 'Test Clinic', address_building: '1234', address_street: 'King Fahd Road', address_district: 'Olaya',
    address_city: 'Riyadh', address_postal: '12345',
  };
  const api = (method: 'get' | 'post' | 'put', token: string, url: string, body?: Record<string, unknown>) => {
    const r = request(app)[method](`/api/v1/${url}`).set(bearer(token));
    return body ? r.send(body) : r;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    second = (await createUserWithRoles(app, ctx, ['accountant'])).token;
  });
  afterAll(disconnectDb);

  /** A burst of `count` invoices for different patients issued at the same moment by two desks. */
  const burst = async (prefix: string, count: number) => {
    const drafts: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `${prefix}-${i}`, first_name: 'Burst', last_name: `P${i}`, phone: `+96650006${prefix === 'P-CTL' ? '7' : '6'}${String(i).padStart(3, '0')}`, nationality: 'EG' } });
      drafts.push((await api('post', ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Filling', unit_price: 100 + i }] })).body.data.id);
    }
    const answers = await Promise.all(drafts.map((id, i) => api('post', i % 2 === 0 ? ctx.accountant.token : second, `invoices/${id}/issue`)));
    return answers.filter((a) => a.status !== 200).map((a) => `${a.status} ${JSON.stringify(a.body).slice(0, 200)}`);
  };

  it('control: the same burst with e-invoicing off all succeeds (the pool and transaction limits are not the e-invoice code)', async () => {
    expect(await burst('P-CTL', N)).toEqual([]);
  });

  it('issues many invoices at once on one gapless, unforked chain; a refused one leaves no gap', async () => {
    await api('put', ctx.ownerToken, 'einvoicing/settings', TAX);
    await api('post', ctx.ownerToken, 'einvoicing/onboarding/start');
    await api('post', ctx.ownerToken, 'einvoicing/onboarding/compliance-csid', { otp: '123456' });
    await api('post', ctx.ownerToken, 'einvoicing/onboarding/compliance-checks');
    await api('post', ctx.ownerToken, 'einvoicing/onboarding/production-csid');
    expect((await api('put', ctx.ownerToken, 'einvoicing/switch', { enabled: true })).status).toBe(200);
    const drafts: string[] = [];
    for (let i = 0; i < N; i += 1) {
      const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-CC-${i}`, first_name: 'Chain', last_name: `P${i}`, phone: `+9665000065${String(i).padStart(2, '0')}`, nationality: 'EG' } });
      drafts.push((await api('post', ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Filling', unit_price: 100 + i }] })).body.data.id);
    }
    // one citizen without a national ID: refused, and it must not take a place
    const citizen = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-CC-CIT', first_name: 'Citizen', last_name: 'NoId', phone: '+966500006599', nationality: 'SA' } });
    const refusedDraft = (await api('post', ctx.accountant.token, 'invoices', { patient_id: citizen.id, items: [{ description: 'Filling', unit_price: 100 }] })).body.data.id as string;

    const answers = await Promise.all([
      ...drafts.map((id, i) => api('post', i % 2 === 0 ? ctx.accountant.token : second, `invoices/${id}/issue`)),
      api('post', ctx.accountant.token, `invoices/${refusedDraft}/issue`),
    ]);
    const failed = answers.slice(0, N).filter((a) => a.status !== 200).map((a) => `${a.status} ${JSON.stringify(a.body).slice(0, 200)}`);
    expect(failed).toEqual([]);
    expect(answers[N].status).toBe(409);

    const docs = await prisma.eInvoiceDocument.findMany({ orderBy: { icv: 'asc' } });
    expect(docs).toHaveLength(N);
    docs.forEach((d, index) => {
      expect(d.icv).toBe(BigInt(index + 1));
      expect(d.pih).toBe(index === 0 ? INITIAL_PIH : docs[index - 1].hash);
    });
    expect(new Set(docs.map((d) => d.hash)).size).toBe(N);
    expect(new Set(docs.map((d) => d.uuid)).size).toBe(N);
    const unit = await prisma.eInvoiceUnit.findFirstOrThrow();
    expect(unit.last_icv).toBe(BigInt(N));
    expect(unit.last_hash).toBe(docs[N - 1].hash);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: refusedDraft } })).status).toBe('draft');
  });
});
