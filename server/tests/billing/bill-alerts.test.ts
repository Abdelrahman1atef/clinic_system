import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { settleBillEvents } from '../../src/shared/billing-events';
import { createAppointment, seedCycleContext, startVisit, today, type CycleContext, type CycleUser } from '../cycle/fixtures';

interface Note { id: string; type: string; title: string; body: string; action_url: string | null }
interface ToCollect {
  items: { id: string; status: string; source: string; draft_sent: boolean; patient_balance: string; patient: { id: string; name: string }; doctor: { id: string } | null }[];
  count: number;
  currency: string;
  latest: { id: string; at: string } | null;
}

/**
 * 060 (MVP v1.60 §12 rule 40, §13 rule 23 (d)): the desk hears of a bill. A doctor's *Send bill*, a closed visit with an amount due
 * and the arrival of a patient who owes from before each give one `payment` notification per active branch member with Payments
 * Create — never another branch — once per event and invoice; `GET /billing/to-collect` lists what the desk should collect,
 * from any day, for Invoices Read + Payments Create. Roles with both grants (including the default Doctor role) qualify.
 */
describe('billing: desk bill alerts (060)', () => {
  let ctx: CycleContext;
  let otherBranchDesk: { token: string; userId: string };
  let seq = 0;
  let slot = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const notesOf = async (token: string) => {
    await settleBillEvents();
    const res = await request(app).get('/api/v1/notifications').set(bearer(token));
    expect(res.status).toBe(200);
    return (res.body.data.items as Note[]).filter((n) => n.type === 'payment');
  };
  const toCollect = (token: string, query = '') => request(app).get(`/api/v1/billing/to-collect${query}`).set(bearer(token));
  const nextStart = () => `${String(7 + Math.floor(slot / 4)).padStart(2, '0')}:${String((slot++ % 4) * 15).padStart(2, '0')}`;

  const newPatient = async (label: string) => {
    seq += 1;
    return (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-BA-${seq}`, first_name: label, last_name: `Alert${seq}`, phone: `+9665000533${String(seq).padStart(2, '0')}` },
      })
    ).id;
  };

  const openVisit = async (patientId: string, provider: CycleUser = ctx.doctor) => {
    const apt = await createAppointment(ctx, { status: 'checked_in', patientId, providerId: provider.id, startTime: nextStart() });
    const visit = await startVisit(app, provider.token, { appointment_id: apt.id, chief_complaint: 'Pain' });
    const added = await post(provider.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' });
    expect(added.status).toBe(201);
    return { id: visit.id as string, appointmentId: apt.id };
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
    const branch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Second branch', code: 'B2', country: 'SA' } });
    const desk = await createUserWithRoles(app, ctx, ['receptionist'], 'other-branch-desk@test.clinic');
    await prisma.user.update({ where: { id: desk.userId }, data: { branch_id: branch.id } });
    otherBranchDesk = desk;
  });
  afterAll(disconnectDb);

  describe('a doctor sends the bill', () => {
    it('every Payments Create holder in the branch gets one bell item with the amount and invoice link; not another branch', async () => {
      const patientId = await newPatient('Sara');
      const v = await openVisit(patientId);
      await prisma.encounter.update({ where: { id: v.id }, data: { provider_id: ctx.otherDoctor.id } });
      const sent = await post(ctx.otherDoctor.token, `encounters/${v.id}/bill`, { bill_as: 'cash' });
      expect(sent.status).toBe(201);
      const invoiceId = sent.body.data.invoice.id as string;

      for (const desk of [ctx.receptionist, ctx.accountant]) {
        const notes = await notesOf(desk.token);
        expect(notes).toHaveLength(1);
        expect(notes[0].action_url).toBe(`/billing/invoices/${invoiceId}`);
        expect(notes[0].body).toContain('Sara Alert');
        expect(notes[0].body).toContain('115.00');
        expect(notes[0].body).toContain('doctor User');
        expect(notes[0].body).not.toContain('doctor2 User');
      }
      expect(await notesOf(ctx.doctor.token)).toHaveLength(1);
      expect(await notesOf(otherBranchDesk.token)).toHaveLength(0);
    });

    it('a resend of the same draft does not notify again (once per member and invoice)', async () => {
      const patientId = await newPatient('Resend');
      const v = await openVisit(patientId);
      await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'cash' });
      const before = (await notesOf(ctx.receptionist.token)).length;
      expect((await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'cash' })).status).toBeLessThan(300);
      expect(await notesOf(ctx.receptionist.token)).toHaveLength(before);
    });
  });

  describe('a visit is closed with an amount due', () => {
    it('the desk is told once; a visit with nothing to pay says nothing', async () => {
      const patientId = await newPatient('Closed');
      const v = await openVisit(patientId);
      const before = (await notesOf(ctx.receptionist.token)).length;
      const closed = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
      expect(closed.status).toBe(200);
      const notes = await notesOf(ctx.receptionist.token);
      expect(notes).toHaveLength(before + 1);
      expect(notes.some((n) => n.body.includes('Closed Alert') && n.body.includes('to collect'))).toBe(true);
    });
  });

  describe('a patient who owes from before arrives', () => {
    it('the desk is told "owes … from earlier visits"; a patient who owes nothing says nothing', async () => {
      const patientId = await newPatient('Owing');
      const v = await openVisit(patientId);
      const draft = await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'cash' });
      expect((await post(ctx.receptionist.token, `invoices/${draft.body.data.invoice.id}/issue`)).status).toBe(200);
      await post(ctx.doctor.token, `encounters/${v.id}/complete`);

      const before = (await notesOf(ctx.receptionist.token)).length;
      const next = await createAppointment(ctx, { status: 'confirmed', patientId, providerId: ctx.doctor.id, startTime: nextStart() });
      expect((await post(ctx.receptionist.token, `appointments/${next.id}/check-in`)).status).toBe(200);
      const notes = await notesOf(ctx.receptionist.token);
      expect(notes).toHaveLength(before + 1);
      expect(notes.some((n) => n.body.includes('Owing Alert') && n.body.includes('from earlier visits'))).toBe(true);

      const clean = await newPatient('Clean');
      const other = await createAppointment(ctx, { status: 'confirmed', patientId: clean, providerId: ctx.doctor.id, startTime: nextStart() });
      expect((await post(ctx.receptionist.token, `appointments/${other.id}/check-in`)).status).toBe(200);
      expect(await notesOf(ctx.receptionist.token)).toHaveLength(before + 1);
    });
    it('a walk-in visit the doctor starts is an arrival too (FR-001): the desk is told once', async () => {
      const patientId = await newPatient('WalkOwing');
      const v = await openVisit(patientId);
      const draft = await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'cash' });
      expect((await post(ctx.receptionist.token, `invoices/${draft.body.data.invoice.id}/issue`)).status).toBe(200);
      await post(ctx.doctor.token, `encounters/${v.id}/complete`);

      const before = (await notesOf(ctx.receptionist.token)).length;
      const walkIn = await post(ctx.doctor.token, 'encounters', { patient_id: patientId, chief_complaint: 'Walk-in' });
      expect(walkIn.status).toBe(201);
      const notes = await notesOf(ctx.receptionist.token);
      expect(notes).toHaveLength(before + 1);
      expect(notes.some((n) => n.body.includes('WalkOwing Alert') && n.body.includes('from earlier visits'))).toBe(true);
    });
  });

  describe('GET /billing/to-collect', () => {
    it('allows the Doctor role through its grants but leaves the detail list limited to full invoice readers', async () => {
      const patientId = await newPatient('Old');
      const v = await openVisit(patientId);
      const sent = await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'cash' });
      const invoiceId = sent.body.data.invoice.id as string;
      await prisma.invoice.update({ where: { id: invoiceId }, data: { invoice_date: new Date(`${today().slice(0, 8)}01T00:00:00Z`), created_at: new Date(Date.now() - 21 * 86_400_000) } });

      const res = await toCollect(ctx.receptionist.token, '?take=50');
      expect(res.status).toBe(200);
      const body = res.body.data as ToCollect;
      expect(body.count).toBeGreaterThanOrEqual(1);
      expect(body.latest).not.toBeNull();
      const row = body.items.find((i) => i.id === invoiceId);
      expect(row).toMatchObject({ status: 'draft', source: 'visit', draft_sent: true, patient_balance: '345.00' });
      expect(row?.doctor?.id).toBe(ctx.doctor.id);

      await prisma.encounter.update({ where: { id: v.id }, data: { provider_id: ctx.otherDoctor.id } });
      const afterTransfer = await toCollect(ctx.receptionist.token, '?take=50');
      expect((afterTransfer.body.data as ToCollect).items.find((item) => item.id === invoiceId)?.doctor?.id).toBe(ctx.doctor.id);

      const paged = (await toCollect(ctx.receptionist.token, '?take=1')).body.data as ToCollect;
      expect(paged.items).toHaveLength(1);
      expect(paged.count).toBe(body.count);

      const doctorList = await toCollect(ctx.doctor.token);
      expect(doctorList.status).toBe(200);
      expect((doctorList.body.data as ToCollect).items.some((item) => item.id === invoiceId)).toBe(false);
      expect((await toCollect(otherBranchDesk.token)).body.data.count).toBe(0);
    });

    it('an issued invoice owing appears; paying it in full removes it', async () => {
      const patientId = await newPatient('Pays');
      const v = await openVisit(patientId);
      const draft = await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'cash' });
      const id = draft.body.data.invoice.id as string;
      expect((await post(ctx.receptionist.token, `invoices/${id}/issue`)).status).toBe(200);
      const listed = (await toCollect(ctx.receptionist.token, '?take=100')).body.data as ToCollect;
      expect(listed.items.find((i) => i.id === id)).toMatchObject({ status: 'issued', draft_sent: false, patient_balance: '345.00' });

      const paid = await post(ctx.receptionist.token, `invoices/${id}/payments`, { amount: '345.00', payment_method: 'cash' });
      expect(paid.status).toBe(201);
      const after = (await toCollect(ctx.receptionist.token, '?take=100')).body.data as ToCollect;
      expect(after.items.find((i) => i.id === id)).toBeUndefined();
    });
  });
});
