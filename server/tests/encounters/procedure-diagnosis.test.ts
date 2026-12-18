import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, provisionRoles, loginAs, bearer, setUpBilling, ADMIN_PASSWORD, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg, msgWith } from '../setup/i18n';

type Refusal = { field: string; message: string };
type EarlierDiagnosis = { id: string; code: string | null; name: string; encounter_id: string; encounter_number: string; tooth_numbers: number[] };

/**
 * 051 (MVP v1.49 §9 rule 26, §21 Encounter 5–9; spec FR-010–FR-013): a service names the diagnosis it treats — a live
 * finding of kind diagnosis of the same patient from a visit that is not cancelled (this one or an earlier one; for an
 * own-scope doctor this visit or one of theirs). `Organization.services_need_diagnosis` makes the link required on a new
 * service; a linked diagnosis cannot be removed; the visit carries the setting and the earlier diagnoses it may offer.
 */
describe('051: services linked to a diagnosis (MVP v1.49 §9 rule 26)', () => {
  let ctx: SeededContext;
  let doctor: { id: string; token: string };
  let otherDoctor: { id: string; token: string };
  let admin: { userId: string; token: string };
  let assistant: { userId: string; token: string };
  let patientId: string;
  let otherPatientId: string;
  let earlierVisitId: string;
  let visitId: string;
  let visitDx: string;
  let symptomId: string;
  let removedDx: string;
  let earlierDx: string;
  let othersDx: string;
  let cancelledDx: string;
  let otherPatientDx: string;
  let foreignDx: string;

  const post = (token: string, path: string, body: object = {}) => request(app).post(`/api/v1/${path}`).set(bearer(token)).send(body);
  const put = (token: string, path: string, body: object) => request(app).put(`/api/v1/${path}`).set(bearer(token)).send(body);
  const get = (token: string, path: string) => request(app).get(`/api/v1/${path}`).set(bearer(token));
  const openVisit = async (token: string, patient: string, complaint: string) => {
    const res = await post(token, 'encounters', { patient_id: patient, chief_complaint: complaint });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };
  const diagnose = async (token: string, encounterId: string, body: Record<string, unknown>) => {
    const res = await post(token, `encounters/${encounterId}/diagnoses`, body);
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };
  const addService = (token: string, body: Record<string, unknown>, encounterId = visitId) =>
    post(token, `encounters/${encounterId}/procedures`, { name: 'Root canal', unit_price: '400.00', ...body });
  const refusal = (key: string, field: string): Refusal => ({ field, message: msg(key) });
  const setting = (on: boolean) => prisma.organization.update({ where: { id: ctx.organizationId }, data: { services_need_diagnosis: on } });

  /** A second clinic with its own doctor, patient and diagnosis — its id must never be linkable from the first. */
  const seedForeignDiagnosis = async () => {
    const email = 'owner-051@isolation.test';
    const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other clinic 051', email, phone: '+966500000051', ...setUpBilling() } });
    const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main 051', code: 'M-051', is_main: true } });
    const roles = await provisionRoles(organization.id);
    await prisma.user.create({
      data: {
        organization_id: organization.id, branch_id: branch.id, email: 'dr-051@isolation.test', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Other', last_name: 'Doctor', is_provider: true, user_roles: { create: [{ role_id: roles.doctor }] },
      },
    });
    const token = await loginAs(app, 'dr-051@isolation.test', ADMIN_PASSWORD);
    const patient = await prisma.patient.create({
      data: { branch_id: branch.id, patient_number: 'P-051-F', first_name: 'Foreign', last_name: 'Patient', phone: '+966500005100' },
    });
    const encounter = await openVisit(token, patient.id, 'Elsewhere');
    return { token, encounterId: encounter, diagnosisId: await diagnose(token, encounter, { name: 'Foreign pulpitis' }) };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await loginAs(app);
    patientId = (await seedBranchCalendar(ctx)).patient.id;
    otherPatientId = (
      await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-051-2', first_name: 'Omar', last_name: 'Saleh', phone: '+966500001051' } })
    ).id;
    doctor = await seedProvider(app, ctx, { schedule: false });
    otherDoctor = await seedProvider(app, ctx, { schedule: false });
    admin = await createUserWithRoles(app, ctx, ['admin']);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);

    // The doctor's earlier visit, closed: its diagnosis is offered to a later stage of the work (§21 Encounter 6).
    earlierVisitId = await openVisit(doctor.token, patientId, 'Stage 1');
    earlierDx = await diagnose(doctor.token, earlierVisitId, { name: 'Irreversible pulpitis', code: 'K04.02', tooth_numbers: [30] });
    expect((await post(doctor.token, `encounters/${earlierVisitId}/complete`)).status).toBe(200);

    // Another doctor's closed visit of the same patient (§21 Encounter 8).
    const others = await openVisit(otherDoctor.token, patientId, 'Other doctor');
    othersDx = await diagnose(otherDoctor.token, others, { name: 'Gingivitis' });
    expect((await post(otherDoctor.token, `encounters/${others}/complete`)).status).toBe(200);

    // A visit cancelled after its diagnosis was recorded (§21 Encounter 9).
    const cancelled = await openVisit(doctor.token, patientId, 'Opened by mistake');
    cancelledDx = await diagnose(doctor.token, cancelled, { name: 'Caries' });
    expect((await post(doctor.token, `encounters/${cancelled}/cancel`, { reason: 'Opened by mistake' })).status).toBe(200);

    // Another patient's diagnosis.
    const elsewhere = await openVisit(doctor.token, otherPatientId, 'Other patient');
    otherPatientDx = await diagnose(doctor.token, elsewhere, { name: 'Abscess' });

    // Today's visit: a diagnosis on tooth 30, a symptom and a removed diagnosis.
    visitId = await openVisit(doctor.token, patientId, 'Pain on 30');
    visitDx = await diagnose(doctor.token, visitId, { name: 'Apical periodontitis', code: 'K04.5', tooth_numbers: [30] });
    symptomId = await diagnose(doctor.token, visitId, { kind: 'symptom', name: 'Pain on biting' });
    removedDx = await diagnose(doctor.token, visitId, { name: 'Removed one' });
    expect((await request(app).delete(`/api/v1/diagnoses/${removedDx}`).set(bearer(doctor.token))).status).toBe(200);

    foreignDx = (await seedForeignDiagnosis()).diagnosisId;
  });
  afterEach(() => setting(false));
  afterAll(disconnectDb);

  describe('the link (FR-010)', () => {
    it("links a diagnosis of this visit — the answer and the visit's services carry it (US4 scenario 1)", async () => {
      const res = await addService(doctor.token, { tooth_number: 30, diagnosis_id: visitDx });
      expect(res.status).toBe(201);
      expect(res.body.data.diagnosis_id).toBe(visitDx);
      expect(res.body.data.diagnosis).toMatchObject({ id: visitDx, code: 'K04.5', name: 'Apical periodontitis', encounter_id: visitId });

      const detail = await get(doctor.token, `encounters/${visitId}`);
      const row = detail.body.data.procedures.find((p: { id: string }) => p.id === res.body.data.id);
      expect(row.diagnosis).toMatchObject({ id: visitDx, encounter_id: visitId });
    });

    it("links an earlier visit's diagnosis of the same patient — root canal stage 2 (§21 Encounter 6)", async () => {
      const res = await addService(doctor.token, { tooth_number: 30, diagnosis_id: earlierDx });
      expect(res.status).toBe(201);
      expect(res.body.data.diagnosis).toMatchObject({ id: earlierDx, name: 'Irreversible pulpitis', encounter_id: earlierVisitId });
    });

    it.each([
      ['another patient', () => otherPatientDx],
      ['a symptom', () => symptomId],
      ['a removed finding', () => removedDx],
      ['a cancelled visit', () => cancelledDx],
      ["another organisation's diagnosis", () => foreignDx],
    ])('refuses %s (400 field diagnosis_id)', async (_label, idOf) => {
      const before = await prisma.procedure.count({ where: { encounter_id: visitId } });
      const res = await addService(doctor.token, { diagnosis_id: idOf() });
      expect(res.status).toBe(400);
      expect(res.body.error).toEqual([refusal('errors.diagnosis_link_invalid', 'diagnosis_id')]);
      expect(await prisma.procedure.count({ where: { encounter_id: visitId } })).toBe(before);
    });

    it("refuses an own-scope doctor another doctor's earlier diagnosis; the Admin may link it (§21 Encounter 8)", async () => {
      const own = await addService(doctor.token, { diagnosis_id: othersDx });
      expect(own.status).toBe(400);
      expect(own.body.error).toEqual([refusal('errors.diagnosis_link_invalid', 'diagnosis_id')]);

      const full = await addService(admin.token, { diagnosis_id: othersDx });
      expect(full.status).toBe(201);
      expect(full.body.data.diagnosis_id).toBe(othersDx);
    });

    it('refuses a malformed id at the validator (400)', async () => {
      const res = await addService(doctor.token, { diagnosis_id: 'not-a-uuid' });
      expect(res.status).toBe(400);
      expect((res.body.error as Refusal[]).map((e) => e.field)).toEqual(['diagnosis_id']);
    });

    it('records the link in the audit diff of an update', async () => {
      const created = await addService(doctor.token, { name: 'Pulpotomy', diagnosis_id: visitDx });
      const updated = await put(doctor.token, `procedures/${created.body.data.id}`, { diagnosis_id: earlierDx });
      expect(updated.status).toBe(200);
      expect(updated.body.data.diagnosis).toMatchObject({ id: earlierDx });
      const audited = await waitForAudit({ entity_type: 'procedure', entity_id: created.body.data.id, action: 'update' });
      expect((audited.changes as Record<string, unknown>).diagnosis_id).toEqual({ before: visitDx, after: earlierDx });
    });
  });

  describe('Services need a diagnosis (FR-011, §21 Encounter 7)', () => {
    it('refuses a new service without a link when the setting is on, accepts it when off', async () => {
      await setting(true);
      const refused = await addService(doctor.token, { name: 'Unlinked' });
      expect(refused.status).toBe(400);
      expect(refused.body.error).toEqual([refusal('errors.procedure_diagnosis_required', 'diagnosis_id')]);
      expect((await addService(doctor.token, { name: 'Linked', diagnosis_id: visitDx })).status).toBe(201);

      await setting(false);
      expect((await addService(doctor.token, { name: 'Unlinked, setting off' })).status).toBe(201);
    });

    it('lets an edit change the link but not clear it while on; clears it while off', async () => {
      const created = await addService(doctor.token, { name: 'Re-linked', diagnosis_id: visitDx });
      await setting(true);
      const changed = await put(doctor.token, `procedures/${created.body.data.id}`, { diagnosis_id: earlierDx });
      expect(changed.status).toBe(200);
      expect(changed.body.data.diagnosis_id).toBe(earlierDx);
      const cleared = await put(doctor.token, `procedures/${created.body.data.id}`, { diagnosis_id: null });
      expect(cleared.status).toBe(400);
      expect(cleared.body.error).toEqual([refusal('errors.procedure_diagnosis_required', 'diagnosis_id')]);

      await setting(false);
      const free = await put(doctor.token, `procedures/${created.body.data.id}`, { diagnosis_id: null });
      expect(free.status).toBe(200);
      expect(free.body.data.diagnosis_id).toBeNull();
    });

    it('keeps older unlinked services: an edit of other fields and a cancel go through while on', async () => {
      const older = await addService(doctor.token, { name: 'Recorded before the setting' });
      await setting(true);
      const edited = await put(doctor.token, `procedures/${older.body.data.id}`, { notes: 'Checked' });
      expect(edited.status).toBe(200);
      expect(edited.body.data.diagnosis_id).toBeNull();
      const cancelled = await put(doctor.token, `procedures/${older.body.data.id}`, { status: 'cancelled' });
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.data.status).toBe('cancelled');
    });
  });

  describe('removing a linked diagnosis (FR-012, §21 Encounter 5)', () => {
    it('is refused while a live service names it, naming the service; allowed once the service is cancelled', async () => {
      const dx = await diagnose(doctor.token, visitId, { name: 'Fractured cusp', tooth_numbers: [19] });
      const service = await addService(doctor.token, { name: 'Onlay', tooth_number: 19, diagnosis_id: dx });
      expect(service.status).toBe(201);

      const refused = await request(app).delete(`/api/v1/diagnoses/${dx}`).set(bearer(doctor.token));
      expect(refused.status).toBe(409);
      expect(refused.body.message).toBe(msgWith('errors.diagnosis_linked_to_service', { services: 'Onlay' }));
      expect(refused.body.error).toEqual({ services: ['Onlay'] });

      expect((await put(doctor.token, `procedures/${service.body.data.id}`, { status: 'cancelled' })).status).toBe(200);
      const removed = await request(app).delete(`/api/v1/diagnoses/${dx}`).set(bearer(doctor.token));
      expect(removed.status).toBe(200);
      // The cancelled service keeps its link — history.
      expect((await prisma.procedure.findUniqueOrThrow({ where: { id: service.body.data.id } })).diagnosis_id).toBe(dx);
    });
  });

  describe('the visit detail (FR-013)', () => {
    const earlierIdsOf = async (token: string, encounterId = visitId) => {
      const res = await get(token, `encounters/${encounterId}`);
      expect(res.status).toBe(200);
      return (res.body.data.earlier_diagnoses as EarlierDiagnosis[]).map((d) => d.id);
    };

    it('carries the setting', async () => {
      expect((await get(doctor.token, `encounters/${visitId}`)).body.data.services_need_diagnosis).toBe(false);
      await setting(true);
      expect((await get(doctor.token, `encounters/${visitId}`)).body.data.services_need_diagnosis).toBe(true);
    });

    it("offers an own-scope doctor the patient's diagnoses of their other visits — not this visit's, a symptom, a cancelled visit's or another doctor's", async () => {
      const res = await get(doctor.token, `encounters/${visitId}`);
      const earlier = res.body.data.earlier_diagnoses as EarlierDiagnosis[];
      expect(earlier.map((d) => d.id)).toEqual([earlierDx]);
      expect(earlier[0]).toMatchObject({ code: 'K04.02', name: 'Irreversible pulpitis', tooth_numbers: [30], encounter_id: earlierVisitId });
      expect(earlier[0].encounter_number).toMatch(/^ENC-/);
    });

    it('offers a full reader every doctor’s, newest first', async () => {
      expect(await earlierIdsOf(admin.token)).toEqual([othersDx, earlierDx]);
    });

    it('offers nothing to an assistant, nor on a completed visit', async () => {
      expect(await earlierIdsOf(assistant.token)).toEqual([]);
      expect(await earlierIdsOf(doctor.token, earlierVisitId)).toEqual([]);
    });
  });
});
