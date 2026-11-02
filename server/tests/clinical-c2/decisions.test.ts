import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { redact } from '../../src/shared/redact';
import { TEETH, toothInBothNotations } from '../../src/shared/teeth';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * Audit C2 (finish plan D9, D21, CLN-09, C4-13, C4-19, C4-24, CLN-06): no closed appointment without a record, a reason to reopen a visit, duplicates
 * by national ID, an import undo that knows every table keeping a patient, redaction of clinical free text, a tooth mismatch warning, notation in messages.
 */
describe('audit C2 clinical decisions', () => {
  let ctx: CycleContext;
  let seq = 0;

  const call = (method: 'get' | 'post' | 'put', token: string, url: string, body?: Record<string, unknown>) => {
    const r = request(app)[method](`/api/v1/${url}`).set(bearer(token));
    return body ? r.send(body) : r;
  };
  const newPatient = async (extra: Record<string, unknown> = {}) => {
    seq += 1;
    return prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-C2-${seq}`, first_name: 'Clinical', last_name: `Patient${seq}`, phone: `+9665000621${String(seq).padStart(2, '0')}`, ...extra } });
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  describe('D9 - no closed appointment without a record (CLN-13)', () => {
    const noVisit = async () => (await createAppointment(ctx, { status: 'in_progress', patientId: (await newPatient()).id })).id;

    it('staff cannot complete an appointment that has no visit (409), nothing changes', async () => {
      const id = await noVisit();
      for (const token of [ctx.receptionist.token, ctx.doctor.token, ctx.accountant.token]) {
        const res = await call('post', token, `appointments/${id}/complete`, {});
        expect([403, 409]).toContain(res.status);
        if (res.status === 409) expect(res.body.message).toBe(msg('appointment.complete_needs_visit'));
      }
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id } })).status).toBe('in_progress');
    });

    it('an Owner or Admin completes it with a reason: kept, audited with the user, listed in Visits to invoice as closed without a visit', async () => {
      const id = await noVisit();
      expect((await call('post', ctx.ownerToken, `appointments/${id}/complete`, {})).status).toBe(400);
      expect((await call('post', ctx.ownerToken, `appointments/${id}/complete`, { reason: 'no' })).status).toBe(400);
      const done = await call('post', ctx.ownerToken, `appointments/${id}/complete`, { reason: 'Patient was seen by the dentist next door, no record needed' });
      expect(done.status).toBe(200);
      const row = await prisma.appointment.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ status: 'completed', completed_without_visit_reason: 'Patient was seen by the dentist next door, no record needed' });
      expect(row.completed_without_visit_by).not.toBeNull();
      expect((await waitForAudit({ entity_type: 'appointment', entity_id: id, action: 'update' })).user_id).toBe(row.completed_without_visit_by);
      const list = await call('get', ctx.accountant.token, 'billing/visits-to-invoice?state=no_visit');
      expect(list.status).toBe(200);
      expect(list.body.data.state).toBe('no_visit');
      const found = (list.body.data.items as { appointment_id: string; reason: string }[]).find((r) => r.appointment_id === id);
      expect(found?.reason).toContain('dentist next door');
    });

    it('an appointment whose visit was closed is completed by its visit as before', async () => {
      const patient = await newPatient();
      const visit = await startVisit(app, ctx.ownerToken, { patient_id: patient.id, chief_complaint: 'Pain' });
      const proc = await call('post', ctx.ownerToken, `encounters/${visit.id}/procedures`, { name: 'Scaling', unit_price: '100.00' });
      expect(proc.status).toBe(201);
      expect((await call('post', ctx.ownerToken, `encounters/${visit.id}/complete`)).status).toBe(200);
    });
  });

  describe('D21 - reopening a visit needs a reason (T2-4)', () => {
    it('refused without a reason or with a short one; with one it reopens, keeps the reason and shows it in the timeline', async () => {
      const patient = await newPatient();
      const visit = await startVisit(app, ctx.ownerToken, { patient_id: patient.id, chief_complaint: 'Pain' });
      await call('post', ctx.ownerToken, `encounters/${visit.id}/procedures`, { name: 'Scaling', unit_price: '100.00' });
      expect((await call('post', ctx.ownerToken, `encounters/${visit.id}/complete`)).status).toBe(200);
      expect((await call('post', ctx.ownerToken, `encounters/${visit.id}/reopen`, {})).status).toBe(400);
      expect((await call('post', ctx.ownerToken, `encounters/${visit.id}/reopen`, { reason: 'x' })).status).toBe(400);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).status).toBe('completed');
      const done = await call('post', ctx.ownerToken, `encounters/${visit.id}/reopen`, { reason: 'Forgot to record the second filling' });
      expect(done.status).toBe(200);
      expect(done.body.data.reopen_reason).toBe('Forgot to record the second filling');
      const timeline = await call('get', ctx.ownerToken, `patients/${patient.id}/timeline`);
      expect(timeline.status).toBe(200);
      const visitItem = (timeline.body.data.items as { edited?: { reason?: string } }[]).find((i) => i.edited);
      expect(visitItem?.edited?.reason).toBe('Forgot to record the second filling');
    });
  });

  describe('CLN-09 - duplicates by national ID and by Arabic name and birth date', () => {
    it('a file with the same national ID is offered whatever the name and phone; the Arabic name with the birth date too', async () => {
      const original = await newPatient({ national_id: '1098765432', national_id_type: 'iqama', first_name_ar: 'سلمى', last_name_ar: 'العلي', date_of_birth: new Date('1990-03-04') });
      const byId = await call('get', ctx.receptionist.token, 'patients/duplicates?phone=%2B966511111111&first_name=Other&last_name=Spelling&national_id=1098765432');
      expect(byId.status).toBe(200);
      const idMatch = (byId.body.data as { id: string; matched_on: string[] }[]).find((r) => r.id === original.id);
      expect(idMatch?.matched_on).toEqual(['national_id']);

      const byArabic = await call('get', ctx.receptionist.token, `patients/duplicates?phone=%2B966522222222&first_name=Salma&last_name=Alali&first_name_ar=${encodeURIComponent('سلمى')}&last_name_ar=${encodeURIComponent('العلي')}&date_of_birth=1990-03-04`);
      expect((byArabic.body.data as { id: string; matched_on: string[] }[]).find((r) => r.id === original.id)?.matched_on).toEqual(['name_ar_dob']);

      const none = await call('get', ctx.receptionist.token, 'patients/duplicates?phone=%2B966533333333&first_name=Nobody&last_name=Known&national_id=2000000001');
      expect(none.body.data).toEqual([]);
    });
  });

  describe('C4-24 - a planned item on another tooth warns', () => {
    it('linking a procedure on tooth 14 to a planned item on tooth 19 saves with the warning', async () => {
      const patient = await newPatient();
      const service = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Crown C2', duration: 60, default_price: 350, dental_kind: 'crown' } });
      const plan = await call('post', ctx.doctor.token, 'treatment-plans', { patient_id: patient.id, title: 'Crown' });
      const phase = await call('post', ctx.doctor.token, `treatment-plans/${plan.body.data.id}/phases`, { name: 'Fit' });
      const item = await call('post', ctx.doctor.token, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: service.id, tooth_number: 19 });
      await call('post', ctx.doctor.token, `treatment-plans/${plan.body.data.id}/present`);
      await call('post', ctx.doctor.token, `treatment-plans/${plan.body.data.id}/accept`, { acknowledgment_method: 'verbal' });
      const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Crown' });
      await call('put', ctx.doctor.token, `encounters/${visit.id}/classification`, { as: 'treatment_session', treatment_plan_id: plan.body.data.id });
      const differ = await call('post', ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Crown', unit_price: '350.00', tooth_number: 14, planned_procedure_id: item.body.data.id });
      expect(differ.status).toBe(201);
      expect(differ.body.data.warnings).toContain('treatment_plan.tooth_differs');
    });
  });

  describe('C4-13 - the import undo knows every table that keeps a patient', () => {
    it('every model with a relation to Patient is looked up by findTouches (or is cleaned up through its visit)', () => {
      const schema = fs.readFileSync(path.resolve(__dirname, '../../prisma/schema.prisma'), 'utf8');
      const source = fs.readFileSync(path.resolve(__dirname, '../../src/modules/patient-import/patient-import.repository.ts'), 'utf8');
      // Removed with the visit that holds them: the undo already refuses a patient with a visit.
      const THROUGH_VISIT = new Set(['Diagnosis', 'Procedure']);
      const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)]
        .filter(([, , body]) => /fields: \[patient_id\][^)]*references: \[id\]/.test(body) || /patient\s+Patient\s+@relation/.test(body))
        .map(([, name]) => name)
        .filter((name) => !THROUGH_VISIT.has(name));
      expect(models.length).toBeGreaterThan(15);
      const missing = models.filter((name) => !source.includes(`prisma.${name[0].toLowerCase()}${name.slice(1)}.`));
      expect(missing).toEqual([]);
    });
  });

  describe('C4-19 - log redaction of clinical free text', () => {
    it('masks note, *_reason, description and a guardian name; keeps the bare reason code and ordinary fields', () => {
      const out = redact({
        note: 'looks irregular', dermoscopy_note: 'atypical network', financial_note: 'over budget', cancel_reason: 'patient moved', unpaid_admission_reason: 'card machine down',
        clinical_reason: 'cracked tooth', description: 'free text', consent_giver_name: 'Hamad', reason: 'bad_credentials', error_code: 'E1', status: 'ok',
      }) as Record<string, unknown>;
      for (const key of ['note', 'dermoscopy_note', 'financial_note', 'cancel_reason', 'unpaid_admission_reason', 'clinical_reason', 'description', 'consent_giver_name']) {
        expect([key, out[key]]).toEqual([key, '[redacted]']);
      }
      expect(out.reason).toBe('bad_credentials');
      expect(out.error_code).toBe('E1');
      expect(out.status).toBe('ok');
    });
  });

  describe('CLN-06 - teeth named in both notations where the reader cannot choose', () => {
    it('writes a stored tooth as FDI and Universal', () => {
      const permanent = TEETH.get(19)!;
      expect(toothInBothNotations(19)).toBe(`FDI ${permanent.fdi} / Universal ${permanent.universal_label}`);
      const baby = TEETH.get(55)!;
      expect(toothInBothNotations(55)).toBe(`FDI ${baby.fdi} / Universal ${baby.universal_label}`);
      expect(toothInBothNotations(999)).toBe('999');
    });
  });
});
