import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, type SeededContext, asOrg } from '../setup/auth';
import { startAudit, waitForAudit, expectNoAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { DEFAULT_CONSENT, forPatient, forPatients } from '../../src/modules/consent/consent.service';

/**
 * 023 US5 T019 (MVP v1.18 §13 rule 13, §14 MarketingConsent, research R7, contracts/endpoints.md *Consent*): the
 * patient's communication preferences — defaults when nothing is recorded, an upsert that stamps the date and the
 * user, a self-recorded `marketing_consent` audit diff, Patients Read / Update gates, organisation scoping.
 */
describe('patient communication preferences (consent)', () => {
  let ctx: SeededContext;
  let receptionist: string;
  let receptionistId: string;
  let assistant: string;
  let accountant: string;
  let doctor: string;
  let patientId: string;
  let foreignPatientId: string;

  const get = (token: string, id = patientId) => request(app).get(`/api/v1/patients/${id}/consent`).set(bearer(token));
  const put = (token: string, body: unknown, id = patientId) => request(app).put(`/api/v1/patients/${id}/consent`).set(bearer(token)).send(body as object);
  const fieldError = (res: request.Response, field: string) => (res.body.error as { field: string; message: string }[] | undefined)?.find((e) => e.field === field)?.message;

  const newPatient = async (number: string, branchId = ctx.branchId) =>
    (
      await prisma.patient.create({
        data: { branch_id: branchId, patient_number: number, first_name: 'Lina', last_name: 'Hassan', phone: '+966500002222', gender: 'female', date_of_birth: new Date('1988-05-01') },
      })
    ).id;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    ({ token: receptionist, userId: receptionistId } = await createUserWithRoles(app, ctx, ['receptionist']));
    assistant = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    accountant = (await createUserWithRoles(app, ctx, ['accountant'])).token;
    doctor = (await createUserWithRoles(app, ctx, ['doctor'])).token;
    patientId = await newPatient('P-CONSENT-1');
    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other Clinic', email: 'other@test.clinic', phone: '+966500000077' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTH' } });
    foreignPatientId = await newPatient('P-CONSENT-X', otherBranch.id);
  });
  afterAll(disconnectDb);

  it('reads the defaults with recorded: false when nothing is recorded (WhatsApp, SMS, e-mail on; marketing off)', async () => {
    const res = await get(receptionist);
    expect(res.status).toBe(200);
    // 024 (research R15) adds how, when and by whom marketing consent was last given or withdrawn — empty here.
    expect(res.body.data).toEqual({
      whatsapp_opt_in: true, sms_opt_in: true, email_opt_in: true, marketing_opt_in: false, consent_date: null, updated_by: null,
      marketing_method: null, marketing_changed_at: null, marketing_changed_by: null, recorded: false,
    });
    expect(DEFAULT_CONSENT).toEqual({ whatsapp_opt_in: true, sms_opt_in: true, email_opt_in: true, marketing_opt_in: false });
  });

  it('lets every Patients Read holder read it (assistant, accountant, doctor)', async () => {
    for (const token of [assistant, accountant, doctor]) {
      const res = await get(token);
      expect(res.status).toBe(200);
      expect(res.body.data.recorded).toBe(false);
    }
  });

  it('records the first change: the named flag changes, the others keep the defaults; date and user stamped; audited', async () => {
    const before = Date.now();
    const res = await put(receptionist, { whatsapp_opt_in: false });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(msg('messages.consent_saved'));
    expect(res.body.data).toMatchObject({
      whatsapp_opt_in: false, sms_opt_in: true, email_opt_in: true, marketing_opt_in: false, recorded: true, updated_by: { id: receptionistId },
    });
    expect(new Date(res.body.data.consent_date).getTime()).toBeGreaterThanOrEqual(before - 1000);

    const row = await prisma.marketingConsent.findUniqueOrThrow({ where: { patient_id: patientId } });
    expect(row).toMatchObject({ whatsapp_opt_in: false, sms_opt_in: true, updated_by: receptionistId });

    const entry = await waitForAudit({ entity_type: 'marketing_consent', entity_id: patientId, action: 'update' });
    expect(entry.user_id).toBe(receptionistId);
    expect(entry.changes).toEqual({
      whatsapp_opt_in: { before: true, after: false },
      recorded: { before: false, after: true },
    });
    // The middleware does not record it a second time as an update of the patient.
    expect(await expectNoAudit({ entity_type: 'patient', entity_id: patientId, action: 'update' })).toBe(0);
  });

  it('a later change keeps the other flags and records only what changed', async () => {
    const res = await put(receptionist, { marketing_opt_in: true, sms_opt_in: true });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ whatsapp_opt_in: false, sms_opt_in: true, email_opt_in: true, marketing_opt_in: true });
    const entry = await waitForAudit({ entity_type: 'marketing_consent', entity_id: patientId, action: 'update', changes: { path: ['marketing_opt_in', 'after'], equals: true } });
    // 024 (research R15): switching marketing on records its method (in person by default) — the diff names it.
    expect(entry.changes).toEqual({ marketing_opt_in: { before: false, after: true }, marketing_method: { before: null, after: 'in_person' } });
  });

  it('saving the same values writes no audit entry', async () => {
    const count = await prisma.auditLog.count({ where: { entity_type: 'marketing_consent', entity_id: patientId } });
    const res = await put(receptionist, { marketing_opt_in: true });
    expect(res.status).toBe(200);
    expect(await expectNoAudit({ entity_type: 'marketing_consent', entity_id: patientId })).toBe(count);
  });

  it('refuses an empty change and anything but a real boolean (422)', async () => {
    const empty = await put(receptionist, {});
    expect(empty.status).toBe(422);
    expect(empty.body.message).toBe(msg('consent.nothing_to_change'));

    const unknownOnly = await put(receptionist, { phone_opt_in: false });
    expect(unknownOnly.status).toBe(422);
    expect(unknownOnly.body.message).toBe(msg('consent.nothing_to_change'));

    for (const value of ['no', 'true', 1, null]) {
      const res = await put(receptionist, { sms_opt_in: value });
      expect(res.status).toBe(422);
      expect(fieldError(res, 'sms_opt_in')).toBeDefined();
    }
    const badId = await request(app).get('/api/v1/patients/not-a-uuid/consent').set(bearer(receptionist));
    expect(badId.status).toBe(422);
  });

  it('refuses assistant and accountant writers while the Doctor with Patients Update can record consent', async () => {
    for (const token of [assistant, accountant]) {
      const res = await put(token, { email_opt_in: false });
      expect(res.status).toBe(403);
    }
    expect((await put(doctor, { email_opt_in: false })).status).toBe(200);
    expect((await prisma.marketingConsent.findUniqueOrThrow({ where: { patient_id: patientId } })).email_opt_in).toBe(false);
  });

  it("answers 404 for another organisation's patient and an unknown id", async () => {
    expect((await get(receptionist, foreignPatientId)).status).toBe(404);
    expect((await put(receptionist, { sms_opt_in: false }, foreignPatientId)).status).toBe(404);
    expect((await get(receptionist, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect(await prisma.marketingConsent.count({ where: { patient_id: foreignPatientId } })).toBe(0);
  });

  it('gives the send path and the scheduler the flags (defaults for patients without a record)', async () => {
    const other = await newPatient('P-CONSENT-2');
    expect(await asOrg(ctx.organizationId, () => forPatient(other))).toEqual(DEFAULT_CONSENT);
    expect(await asOrg(ctx.organizationId, () => forPatient(patientId))).toEqual({ whatsapp_opt_in: false, sms_opt_in: true, email_opt_in: false, marketing_opt_in: true });
    const many = await asOrg(ctx.organizationId, () => forPatients([patientId, other, patientId]));
    expect(many.size).toBe(2);
    expect(many.get(patientId)?.whatsapp_opt_in).toBe(false);
    expect(many.get(other)).toEqual(DEFAULT_CONSENT);
    expect((await asOrg(ctx.organizationId, () => forPatients([]))).size).toBe(0);
  });
});
