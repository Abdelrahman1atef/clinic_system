import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit, expectNoAudit } from '../setup/audit';
import { msg } from '../setup/i18n';

/**
 * 024 T036 (MVP v1.19 §14 rule 19, research R15, FR-028, FR-031; contracts/endpoints.md *Changed 023 routes* — consent):
 * how marketing consent was last given or withdrawn. `PUT /patients/:id/consent` takes `marketing_method` (in person,
 * phone, signed form — never `patient_reply`, which only the WhatsApp webhook writes); switching marketing on or off
 * stores the method (in person by default), the time and the user; the method alone re-saves while marketing is on; a
 * channel-only change leaves the marketing fields as they were. `GET` returns the three fields (the user as a person
 * reference); the self-recorded `marketing_consent` audit diff includes the method.
 */
describe('marketing consent method (US6)', () => {
  let ctx: SeededContext;
  let receptionist: string;
  let receptionistId: string;
  let secondDesk: string;
  let secondDeskId: string;
  let patientId: string;

  const get = (token: string, id = patientId) => request(app).get(`/api/v1/patients/${id}/consent`).set(bearer(token));
  const put = (token: string, body: unknown, id = patientId) => request(app).put(`/api/v1/patients/${id}/consent`).set(bearer(token)).send(body as object);
  const fieldError = (res: request.Response, field: string) => (res.body.error as { field: string; message: string }[] | undefined)?.find((e) => e.field === field)?.message;
  const rowOf = (id = patientId) => prisma.marketingConsent.findUniqueOrThrow({ where: { patient_id: id } });

  let n = 0;
  const newPatient = async () => {
    n += 1;
    return (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-CM-${n}`, first_name: 'Lina', last_name: 'Hassan', phone: '+966500003333', gender: 'female', date_of_birth: new Date('1988-05-01') },
      })
    ).id;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    ({ token: receptionist, userId: receptionistId } = await createUserWithRoles(app, ctx, ['receptionist']));
    ({ token: secondDesk, userId: secondDeskId } = await createUserWithRoles(app, ctx, ['receptionist']));
    patientId = await newPatient();
  });
  afterAll(disconnectDb);

  it('GET without a record: the three marketing fields are empty', async () => {
    const res = await get(receptionist);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ marketing_opt_in: false, marketing_method: null, marketing_changed_at: null, marketing_changed_by: null, recorded: false });
  });

  it('switching marketing on without a method records in person, now and the caller; the audit diff names the method', async () => {
    const before = Date.now();
    const res = await put(receptionist, { marketing_opt_in: true });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      marketing_opt_in: true,
      marketing_method: 'in_person',
      marketing_changed_by: { id: receptionistId, name: 'receptionist User', name_ar: null },
    });
    const at = new Date(res.body.data.marketing_changed_at).getTime();
    expect(at).toBeGreaterThanOrEqual(before - 1000);
    expect(at).toBeLessThanOrEqual(Date.now() + 1000);

    expect(await rowOf()).toMatchObject({ marketing_opt_in: true, marketing_method: 'in_person', marketing_changed_by: receptionistId, updated_by: receptionistId });

    const entry = await waitForAudit({ entity_type: 'marketing_consent', entity_id: patientId, action: 'update' });
    expect(entry.user_id).toBe(receptionistId);
    expect(entry.changes).toEqual({
      marketing_opt_in: { before: false, after: true },
      marketing_method: { before: null, after: 'in_person' },
      recorded: { before: false, after: true },
    });

    // GET returns the same three fields, the user as a person reference.
    const read = await get(receptionist);
    expect(read.body.data).toMatchObject({
      marketing_method: 'in_person',
      marketing_changed_at: res.body.data.marketing_changed_at,
      marketing_changed_by: { id: receptionistId, name: 'receptionist User', name_ar: null },
    });
  });

  it('the method alone (marketing already on) updates the method and the time; the diff is the method', async () => {
    const previous = await rowOf();
    await new Promise((r) => setTimeout(r, 20));
    const res = await put(secondDesk, { marketing_method: 'phone' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ marketing_opt_in: true, marketing_method: 'phone', marketing_changed_by: { id: secondDeskId } });
    const row = await rowOf();
    expect(row.marketing_method).toBe('phone');
    expect(row.marketing_changed_at!.getTime()).toBeGreaterThan(previous.marketing_changed_at!.getTime());
    expect(row.marketing_changed_by).toBe(secondDeskId);

    const entry = await waitForAudit({ entity_type: 'marketing_consent', entity_id: patientId, user_id: secondDeskId, changes: { path: ['marketing_method', 'after'], equals: 'phone' } });
    expect(entry.changes).toEqual({ marketing_method: { before: 'in_person', after: 'phone' } });
  });

  it('the same method again changes nothing and writes no audit entry', async () => {
    const previous = await rowOf();
    const count = await prisma.auditLog.count({ where: { entity_type: 'marketing_consent', entity_id: patientId } });
    const res = await put(receptionist, { marketing_method: 'phone' });
    expect(res.status).toBe(200);
    const row = await rowOf();
    expect(row.marketing_changed_at).toEqual(previous.marketing_changed_at);
    expect(row.marketing_changed_by).toBe(previous.marketing_changed_by);
    expect(await expectNoAudit({ entity_type: 'marketing_consent', entity_id: patientId })).toBe(count);
  });

  it('a channel-only change leaves the marketing fields untouched (the record still stamps its date and user)', async () => {
    const previous = await rowOf();
    const res = await put(receptionist, { sms_opt_in: false });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ sms_opt_in: false, marketing_opt_in: true, marketing_method: 'phone', marketing_changed_by: { id: secondDeskId }, updated_by: { id: receptionistId } });
    const row = await rowOf();
    expect(row).toMatchObject({ sms_opt_in: false, marketing_method: 'phone', marketing_changed_by: secondDeskId, updated_by: receptionistId });
    expect(row.marketing_changed_at).toEqual(previous.marketing_changed_at);

    const entry = await waitForAudit({ entity_type: 'marketing_consent', entity_id: patientId, changes: { path: ['sms_opt_in', 'after'], equals: false } });
    expect(entry.changes).toEqual({ sms_opt_in: { before: true, after: false } });
  });

  it('switching marketing on again while it is on, without a method, changes nothing', async () => {
    const previous = await rowOf();
    const res = await put(receptionist, { marketing_opt_in: true });
    expect(res.status).toBe(200);
    expect((await rowOf()).marketing_changed_at).toEqual(previous.marketing_changed_at);
    expect(res.body.data.marketing_method).toBe('phone');
  });

  it('a withdrawal stores its method, time and user', async () => {
    const res = await put(receptionist, { marketing_opt_in: false, marketing_method: 'signed_form' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ marketing_opt_in: false, marketing_method: 'signed_form', marketing_changed_by: { id: receptionistId } });
    const entry = await waitForAudit({ entity_type: 'marketing_consent', entity_id: patientId, changes: { path: ['marketing_opt_in', 'after'], equals: false } });
    expect(entry.changes).toEqual({
      marketing_opt_in: { before: true, after: false },
      marketing_method: { before: 'phone', after: 'signed_form' },
    });
  });

  it('a withdrawal without a method is recorded as in person', async () => {
    const other = await newPatient();
    expect((await put(receptionist, { marketing_opt_in: true, marketing_method: 'phone' }, other)).body.data.marketing_method).toBe('phone');
    const res = await put(receptionist, { marketing_opt_in: false }, other);
    expect(res.body.data).toMatchObject({ marketing_opt_in: false, marketing_method: 'in_person' });
  });

  it('stores phone and signed form when given with the switch', async () => {
    for (const method of ['phone', 'signed_form'] as const) {
      const id = await newPatient();
      const res = await put(receptionist, { marketing_opt_in: true, marketing_method: method }, id);
      expect(res.status).toBe(200);
      expect(await rowOf(id)).toMatchObject({ marketing_opt_in: true, marketing_method: method, marketing_changed_by: receptionistId });
    }
  });

  it('refuses patient_reply and any other method (422 on marketing_method); nothing changes', async () => {
    const id = await newPatient();
    for (const method of ['patient_reply', 'email', 'IN_PERSON', '', 1, null]) {
      const res = await put(receptionist, { marketing_opt_in: true, marketing_method: method }, id);
      expect(res.status).toBe(422);
      expect(fieldError(res, 'marketing_method')).toBe(msg('consent.method_invalid'));
    }
    expect(await prisma.marketingConsent.count({ where: { patient_id: id } })).toBe(0);
  });

  it('the method alone while marketing is off has nothing to change (422)', async () => {
    const id = await newPatient();
    const res = await put(receptionist, { marketing_method: 'phone' }, id);
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('consent.nothing_to_change'));
    expect(await prisma.marketingConsent.count({ where: { patient_id: id } })).toBe(0);
  });

  it('a channel change sent with a method while marketing stays off keeps the marketing fields empty', async () => {
    const id = await newPatient();
    const res = await put(receptionist, { email_opt_in: false, marketing_method: 'phone' }, id);
    expect(res.status).toBe(200);
    expect(await rowOf(id)).toMatchObject({ email_opt_in: false, marketing_opt_in: false, marketing_method: null, marketing_changed_at: null, marketing_changed_by: null });
  });
});
