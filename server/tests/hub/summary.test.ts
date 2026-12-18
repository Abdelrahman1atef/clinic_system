import bcrypt from 'bcryptjs';
import request from 'supertest';
import { randomUUID } from 'crypto';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import type { SystemRoleSlug } from '../../src/config/permissions';

/**
 * 021 US1 (FR-001, FR-003–FR-005; MVP v1.16 §7 rule 8, research R4): the patient hub's header and Overview come
 * from one read. Each key is there only for a caller who may read its data — absent, not null, otherwise.
 */
// 038: `skin` (Dermatology Read) is a clinical key too; 053: `prescriptions` (Prescriptions Read) as well.
const CLINICAL_KEYS = ['recent_encounters', 'open_findings', 'conditions_by_type', 'condition_teeth', 'perio', 'skin', 'prescriptions'];
const ALL_KEYS = [
  'patient', 'next_appointment', 'upcoming_appointments', 'recent_encounters', 'open_findings', 'conditions_by_type', 'condition_teeth', 'perio', 'active_plans',
  'recent_documents', 'intake', 'coverage', 'balance', 'skin', 'prescriptions',
];

const FUTURE = ['2099-03-01', '2099-03-02', '2099-03-03'];

describe('GET /patients/:id/summary', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  const users = {} as Record<'doctor' | 'doctor2' | 'assistant' | 'receptionist' | 'accountant', { id: string; token: string }>;
  let patientId: string;
  let inactiveId: string;
  let foreignId: string;
  const ids = {} as Record<string, string>;

  const createUser = async (key: keyof typeof users, slug: SystemRoleSlug, isProvider: boolean) => {
    const email = `${key}-hub@test.clinic`;
    const user = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId,
        branch_id: ctx.branchId,
        email,
        password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: key,
        last_name: 'User',
        first_name_ar: key === 'doctor' ? 'دينا' : null,
        last_name_ar: key === 'doctor' ? 'الطبيبة' : null,
        is_provider: isProvider,
        user_roles: { create: [{ role_id: ctx.roles[slug] }] },
      },
    });
    users[key] = { id: user.id, token: await loginAs(app, email) };
  };

  const summary = (token: string, id = patientId) => request(app).get(`/api/v1/patients/${id}/summary`).set(bearer(token));

  let appointmentSeq = 0;
  const appointment = (provider_id: string, date: string, start_time: string, status: 'scheduled' | 'confirmed' | 'completed' | 'cancelled' = 'scheduled') =>
    prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id, appointment_number: `APT-HUB-${++appointmentSeq}`,
        date: new Date(`${date}T00:00:00.000Z`), start_time, end_time: '23:59', duration: 30, status, created_by: ctx.userId,
      },
    });

  let encounterSeq = 0;
  const encounter = (provider_id: string, date: string, status: 'in_progress' | 'completed' | 'cancelled', chief_complaint: string | null = null) =>
    prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id, encounter_number: `ENC-HUB-${++encounterSeq}`,
        encounter_date: new Date(`${date}T00:00:00.000Z`), status, chief_complaint, created_by: provider_id,
      },
    });

  const finding = (encounter_id: string, name: string, certainty: 'suspected' | 'provisional' | 'confirmed' | null, kind: 'diagnosis' | 'symptom' = 'diagnosis', extra: Record<string, unknown> = {}) =>
    prisma.diagnosis.create({ data: { encounter_id, patient_id: patientId, name, kind, certainty, ...extra } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    await createUser('doctor', 'doctor', true);
    await createUser('doctor2', 'doctor', true);
    await createUser('assistant', 'assistant', false);
    await createUser('receptionist', 'receptionist', false);
    await createUser('accountant', 'accountant', false);

    const patient = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'P-HUB-1', first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي',
        phone: '+966500003001', gender: 'female', date_of_birth: new Date('1990-05-04T00:00:00.000Z'), national_id: '1029384756',
        allergies: ['Penicillin'], chronic_conditions: ['Diabetes'], current_medications: ['Metformin'], no_show_count: 3,
      },
    });
    patientId = patient.id;
    inactiveId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-HUB-2', first_name: 'Gone', last_name: 'Away', phone: '+966500003002', status: 'inactive' } })).id;
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Elsewhere' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'E', code: 'E' } });
    foreignId = (await prisma.patient.create({ data: { branch_id: otherBranch.id, patient_number: 'X-HUB-1', first_name: 'S', last_name: 'T', phone: '+966500003003' } })).id;

    // Appointments: the doctor's two upcoming ones, another doctor's earlier one, a past one and a cancelled one.
    ids.apptDoctor2 = (await appointment(users.doctor2.id, FUTURE[0], '09:00', 'confirmed')).id;
    ids.apptDoctorA = (await appointment(users.doctor.id, FUTURE[1], '10:00')).id;
    ids.apptDoctorB = (await appointment(users.doctor.id, FUTURE[2], '11:00')).id;
    await appointment(users.doctor.id, '2020-01-05', '09:00', 'completed');
    await appointment(users.doctor.id, FUTURE[0], '08:00', 'cancelled');

    // Visits: two of the doctor's, one of another doctor's; four in all so the last three are cut.
    const e1 = await encounter(users.doctor.id, '2026-01-10', 'completed', 'Pain on 14');
    const e2 = await encounter(users.doctor2.id, '2026-02-10', 'completed', 'Check-up');
    const e3 = await encounter(users.doctor.id, '2026-03-10', 'cancelled', null);
    const e0 = await encounter(users.doctor.id, '2025-12-01', 'completed', 'Old visit');
    Object.assign(ids, { e0: e0.id, e1: e1.id, e2: e2.id, e3: e3.id });
    ids.suspected = (await finding(e1.id, 'Suspected caries', 'suspected', 'diagnosis', { code: 'K02.9', name_ar: 'تسوس مشتبه', tooth_numbers: [14] })).id;
    ids.provisional = (await finding(e2.id, 'Provisional pulpitis', 'provisional')).id;
    await finding(e1.id, 'Confirmed gingivitis', 'confirmed');
    await finding(e1.id, 'Pain', null, 'symptom');
    await finding(e1.id, 'Deleted suspicion', 'suspected', 'diagnosis', { deleted_at: new Date() });
    await finding(e3.id, 'Suspicion in a cancelled visit', 'suspected');
    for (const [name, status] of [['Filling', 'completed'], ['Scaling', 'completed'], ['Dropped', 'cancelled']] as const) {
      await prisma.procedure.create({ data: { encounter_id: e1.id, patient_id: patientId, provider_id: users.doctor.id, name, unit_price: 10, total_price: 10, status } });
    }

    // Chart: caries on teeth 3 and 14 (two conditions on 3), a treated periapical lesion on 19, a monitored crack on 30.
    const chart = await prisma.dentalChart.create({ data: { patient_id: patientId } });
    const tooth = (tooth_number: number) => prisma.toothRecord.create({ data: { dental_chart_id: chart.id, tooth_number } });
    const [t3, t14, t19, t30] = await Promise.all([tooth(3), tooth(14), tooth(19), tooth(30)]);
    const condition = (tooth_record_id: string, condition: 'caries' | 'periapical_lesion' | 'fracture', status: 'active' | 'treated' | 'monitoring') =>
      prisma.toothCondition.create({ data: { tooth_record_id, condition, severity: 'moderate', status } });
    await condition(t3.id, 'caries', 'active');
    await condition(t3.id, 'caries', 'active');
    await condition(t14.id, 'caries', 'active');
    await condition(t19.id, 'periapical_lesion', 'treated');
    await condition(t30.id, 'fracture', 'monitoring');

    // Perio: two completed exams and a newer draft.
    const exam = (exam_date: string, status: 'draft' | 'completed', bop_pct: number) =>
      prisma.perioExam.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, examiner_id: users.doctor.id, exam_date: new Date(`${exam_date}T00:00:00.000Z`), status,
          summary: status === 'completed' ? { bop_pct, mean_pd: 3.1, mean_cal: 3.4, sites_ge4: 12, sites_ge6: 2, mobile_teeth: 1, furcation_teeth: 0, measured_teeth: 28, measured_sites: 168 } : undefined,
          completed_at: status === 'completed' ? new Date(`${exam_date}T12:00:00.000Z`) : null,
          completed_by: status === 'completed' ? users.doctor.id : null,
        },
      });
    ids.examOld = (await exam('2026-01-01', 'completed', 30)).id;
    ids.examNew = (await exam('2026-03-01', 'completed', 18.5)).id;
    await exam('2026-04-01', 'draft', 0);

    // Plans: one in progress (one of two open items done, a cancelled item not counted) and a completed one.
    const plan = await prisma.treatmentPlan.create({
      data: { branch_id: ctx.branchId, patient_id: patientId, provider_id: users.doctor.id, plan_number: 'TP-HUB-1', title: 'Upper arch', status: 'in_progress' },
    });
    const phase = await prisma.treatmentPhase.create({ data: { treatment_plan_id: plan.id, phase_number: 1, name: 'Phase 1', sort_order: 1 } });
    for (const [i, status] of (['completed', 'planned', 'cancelled'] as const).entries()) {
      await prisma.plannedProcedure.create({ data: { treatment_phase_id: phase.id, name: `Item ${i}`, estimated_price: 10, final_price: 10, status, sort_order: i } });
    }
    await prisma.plannedProcedure.create({ data: { treatment_phase_id: phase.id, name: 'Removed', estimated_price: 10, final_price: 10, sort_order: 9, deleted_at: new Date() } });
    ids.plan = plan.id;
    await prisma.treatmentPlan.create({
      data: { branch_id: ctx.branchId, patient_id: patientId, provider_id: users.doctor.id, plan_number: 'TP-HUB-2', title: 'Done plan', status: 'completed' },
    });

    // Documents: six, the newest private, one archived.
    for (let i = 1; i <= 7; i++) {
      const doc = await prisma.document.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, uploaded_by: users.doctor.id, file_name: `doc-${i}.pdf`, file_path: `x/${i}`, file_size: 10,
          mime_type: 'application/pdf', category: 'lab_report', title: `Doc ${i}`, is_private: i === 7, archived_at: i === 6 ? new Date() : null,
          created_at: new Date(Date.UTC(2026, 0, i)),
        },
      });
      ids[`doc${i}`] = doc.id;
    }

    // The intake recorded on the doctor's next appointment.
    ids.intake = (
      await prisma.visitIntake.create({
        data: { branch_id: ctx.branchId, patient_id: patientId, appointment_id: ids.apptDoctorA, systolic: 120, diastolic: 80, weight: 70, height: 170, recorded_by: users.receptionist.id },
      })
    ).id;
  });
  afterAll(disconnectDb);

  it('gives the owner every key', async () => {
    const res = await summary(ownerToken);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual([...ALL_KEYS].sort());
  });

  it('carries the header fields of the patient, without the matching-only phone columns', async () => {
    const { patient } = (await summary(ownerToken)).body.data;
    expect(patient).toMatchObject({
      id: patientId, patient_number: 'P-HUB-1', first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي', gender: 'female',
      phone: '+966500003001', national_id: '1029384756', status: 'active', allergies: ['Penicillin'], chronic_conditions: ['Diabetes'],
      current_medications: ['Metformin'], no_show_flag: true,
    });
    expect(patient.date_of_birth).toMatch(/^1990-05-04/);
    expect(patient).not.toHaveProperty('phone_normalized');
    expect(patient).not.toHaveProperty('appointments');
  });

  it('lists the upcoming appointments, earliest first, the next one apart, cancelled and past ones left out', async () => {
    const { next_appointment, upcoming_appointments } = (await summary(ownerToken)).body.data;
    expect(next_appointment).toMatchObject({ id: ids.apptDoctor2, date: FUTURE[0], start_time: '09:00', status: 'confirmed', provider: { id: users.doctor2.id, name: 'doctor2 User' } });
    expect(upcoming_appointments.map((a: { id: string }) => a.id)).toEqual([ids.apptDoctor2, ids.apptDoctorA, ids.apptDoctorB]);
  });

  it('shows a doctor all of the patient\'s appointments and visits on the hub (v1.29 clinical continuity, audit AUD-20)', async () => {
    // Until v1.29 the doctor's own scope (§20 note a) hid the other doctor's appointment, visit and finding here while the
    // timeline showed that visit; the hub of one patient now shows the whole picture to every clinical reader.
    const res = await summary(users.doctor.token);
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(data.next_appointment.id).toBe(ids.apptDoctor2);
    expect(data.next_appointment.provider).toMatchObject({ id: users.doctor2.id, name: 'doctor2 User' });
    expect(data.upcoming_appointments.map((a: { id: string }) => a.id)).toEqual([ids.apptDoctor2, ids.apptDoctorA, ids.apptDoctorB]);
    expect(data.recent_encounters.map((e: { id: string }) => e.id)).toEqual([ids.e3, ids.e2, ids.e1]);
    expect(data.open_findings.map((f: { id: string }) => f.id).sort()).toEqual([ids.suspected, ids.provisional].sort());
  });

  it('summarises the last three visits with their counts', async () => {
    const { recent_encounters } = (await summary(ownerToken)).body.data;
    expect(recent_encounters.map((e: { id: string }) => e.id)).toEqual([ids.e3, ids.e2, ids.e1]);
    const e1 = recent_encounters.find((e: { id: string }) => e.id === ids.e1);
    expect(e1).toMatchObject({
      encounter_number: expect.stringMatching(/^ENC-HUB-/), date: '2026-01-10', status: 'completed', chief_complaint: 'Pain on 14',
      provider: { id: users.doctor.id, name: 'doctor User' }, findings_count: 3, procedures_count: 2,
    });
  });

  it('lists the findings still suspected or provisional, outside cancelled visits', async () => {
    const { open_findings } = (await summary(ownerToken)).body.data;
    expect(open_findings.map((f: { id: string }) => f.id).sort()).toEqual([ids.suspected, ids.provisional].sort());
    expect(open_findings.find((f: { id: string }) => f.id === ids.suspected)).toEqual({
      id: ids.suspected, name: 'Suspected caries', name_ar: 'تسوس مشتبه', code: 'K02.9', certainty: 'suspected', tooth_numbers: [14], laterality: null, encounter_id: ids.e1,
      created_at: expect.any(String),
    });
  });

  it('counts the teeth with an open condition by type, treated ones left out', async () => {
    const { conditions_by_type } = (await summary(ownerToken)).body.data;
    expect(conditions_by_type).toEqual({ caries: 2, fracture: 1 });
  });

  it('names those teeth by type, in chart order — each opens its tooth history (021 US2)', async () => {
    const { condition_teeth } = (await summary(ownerToken)).body.data;
    expect(condition_teeth).toEqual({ caries: [3, 14], fracture: [30] });
  });

  it('gives the last completed perio exam and the one before', async () => {
    const { perio } = (await summary(ownerToken)).body.data;
    expect(perio.last_exam).toMatchObject({ id: ids.examNew, exam_date: '2026-03-01', summary: { bop_pct: 18.5, sites_ge4: 12 } });
    expect(perio.previous_exam).toMatchObject({ id: ids.examOld, exam_date: '2026-01-01', summary: { bop_pct: 30 } });
    expect(perio.assessment).toBeNull();
  });

  it('lists the active plans with their completed and total items', async () => {
    const { active_plans } = (await summary(ownerToken)).body.data;
    expect(active_plans).toEqual([{ id: ids.plan, plan_number: 'TP-HUB-1', title: 'Upper arch', status: 'in_progress', completed_items: 1, total_items: 2 }]);
  });

  it('lists the five most recent documents, private ones only for those who may see them (§16 rule 8)', async () => {
    const forDoctor = (await summary(users.doctor.token)).body.data.recent_documents.map((d: { id: string }) => d.id);
    expect(forDoctor).toEqual([ids.doc7, ids.doc5, ids.doc4, ids.doc3, ids.doc2]);
    const forAssistant = (await summary(users.assistant.token)).body.data.recent_documents;
    expect(forAssistant.map((d: { id: string }) => d.id)).toEqual([ids.doc5, ids.doc4, ids.doc3, ids.doc2, ids.doc1]);
    expect(forAssistant[0]).toMatchObject({ title: 'Doc 5', category: 'lab_report', mime_type: 'application/pdf' });
  });

  it('gives the latest intake with its body-mass index', async () => {
    const { intake } = (await summary(ownerToken)).body.data;
    expect(intake).toMatchObject({ id: ids.intake, appointment_id: ids.apptDoctorA, systolic: 120, diastolic: 80, bmi: 24.2 });
  });

  it('gives a receptionist the header, appointments and intake but no clinical key (absent, not null)', async () => {
    const res = await summary(users.receptionist.token);
    expect(res.status).toBe(200);
    const keys = Object.keys(res.body.data);
    expect(keys).toEqual(expect.arrayContaining(['patient', 'next_appointment', 'upcoming_appointments', 'intake']));
    for (const key of [...CLINICAL_KEYS, 'recent_documents']) expect(keys).not.toContain(key);
    // MVP §11 rule 16: the receptionist's (b) read of Treatment Plans is a full read — the plans part is theirs.
    expect(keys).toContain('active_plans');
    // 022 US5: Invoices Read is the receptionist's too, so the balance is theirs.
    expect(keys).toContain('balance');
  });

  it('gives an accountant neither appointments nor the intake', async () => {
    const keys = Object.keys((await summary(users.accountant.token)).body.data);
    for (const key of ['next_appointment', 'upcoming_appointments', 'intake', ...CLINICAL_KEYS, 'recent_documents']) expect(keys).not.toContain(key);
    expect(keys).toEqual(expect.arrayContaining(['patient', 'active_plans', 'balance']));
  });

  it('answers null for a part with nothing in it', async () => {
    const res = await summary(ownerToken, inactiveId);
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(data.patient).toMatchObject({ id: inactiveId, status: 'inactive' });
    expect(data.next_appointment).toBeNull();
    expect(data.perio).toBeNull();
    expect(data.intake).toBeNull();
    expect(data.upcoming_appointments).toEqual([]);
    expect(data.conditions_by_type).toEqual({});
  });

  it('answers 404 for a patient of another organisation or an unknown one', async () => {
    expect((await summary(ownerToken, foreignId)).status).toBe(404);
    expect((await summary(ownerToken, randomUUID())).status).toBe(404);
  });

  /** The hub's *Appointments* tab lists past appointments newest first (FR-007): GET /appointments?order=desc. */
  it('orders the appointment list newest first on request, oldest first by default', async () => {
    const token = ownerToken;
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-ORD-1', first_name: 'O', last_name: 'R', phone: '+966500003101' } });
    let n = 0;
    for (const [date, start_time] of [['2026-01-02', '09:00'], ['2026-01-01', '10:00'], ['2026-01-02', '08:00']]) {
      await prisma.appointment.create({
        data: {
          branch_id: ctx.branchId, patient_id: patient.id, provider_id: ctx.userId, appointment_number: `APT-ORD-${++n}`,
          date: new Date(`${date}T00:00:00.000Z`), start_time, end_time: '23:00', duration: 30, status: 'completed', created_by: ctx.userId,
        },
      });
    }
    const asc = await request(app).get(`/api/v1/appointments?patient_id=${patient.id}`).set(bearer(token));
    expect(asc.body.data.items.map((a: { appointment_number: string }) => a.appointment_number)).toEqual(['APT-ORD-2', 'APT-ORD-3', 'APT-ORD-1']);
    const desc = await request(app).get(`/api/v1/appointments?patient_id=${patient.id}&order=desc`).set(bearer(token));
    expect(desc.status).toBe(200);
    expect(desc.body.data.items.map((a: { appointment_number: string }) => a.appointment_number)).toEqual(['APT-ORD-1', 'APT-ORD-3', 'APT-ORD-2']);
    expect((await request(app).get(`/api/v1/appointments?order=sideways`).set(bearer(token))).status).toBe(400);
  });
});
