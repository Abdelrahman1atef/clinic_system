import fs from 'fs';
import path from 'path';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedTenant, type Tenant } from './fixtures';

/**
 * Hotfix bugfix/tenant-isolation (the 2026-10-08 product overview, Appendix B, finding 4): the patient, appointment, visit and
 * plan numbers come from per-organisation counters, so they are unique per organisation — every organisation starts at
 * 00001 — while one organisation still never holds the same number twice. `organization_id` on the four tables is kept
 * by the database from the row's branch (tenant_numbering migration).
 */
describe('tenant isolation: per-organisation numbering', () => {
  let a: Tenant;
  let b: Tenant;

  const registerPatient = (tenant: Tenant, phone: string) =>
    request(app).post('/api/v1/patients').set(bearer(tenant.token)).send({
      branch_id: tenant.branchId, first_name: 'Sara', last_name: 'Ali', phone, gender: 'female', date_of_birth: '1990-05-01',
    });

  beforeAll(async () => {
    await resetDb();
    a = await seedTenant(app, 'Alpha');
    b = await seedTenant(app, 'Beta');
  });
  afterAll(disconnectDb);

  describe('through the API, in two organisations', () => {
    const numbers: Record<'a' | 'b', { patient?: string; patientId?: string; appointment?: string; encounter?: string; plan?: string }> = { a: {}, b: {} };

    it('registers each organisation\'s first patient as P-00001', async () => {
      for (const [key, tenant, phone] of [['a', a, '+966500000111'], ['b', b, '+966500000222']] as const) {
        const res = await registerPatient(tenant, phone);
        expect(res.status).toBe(201);
        numbers[key].patient = res.body.data.patient_number;
        numbers[key].patientId = res.body.data.id;
      }
      expect(numbers.a.patient).toBe('P-00001');
      expect(numbers.b.patient).toBe('P-00001');
    });

    it('numbers each organisation\'s first appointment APT-00001 and first visit ENC-00001 (a walk-in visit makes both)', async () => {
      for (const [key, tenant] of [['a', a], ['b', b]] as const) {
        const res = await request(app).post('/api/v1/encounters').set(bearer(tenant.token)).send({ patient_id: numbers[key].patientId, chief_complaint: 'Pain' });
        expect(res.status).toBe(201);
        numbers[key].encounter = res.body.data.encounter_number;
        const appointment = await prisma.appointment.findUniqueOrThrow({ where: { id: res.body.data.appointment_id } });
        numbers[key].appointment = appointment.appointment_number;
      }
      expect([numbers.a.appointment, numbers.b.appointment]).toEqual(['APT-00001', 'APT-00001']);
      expect([numbers.a.encounter, numbers.b.encounter]).toEqual(['ENC-00001', 'ENC-00001']);
    });

    it('numbers each organisation\'s first treatment plan TP-00001', async () => {
      for (const [key, tenant] of [['a', a], ['b', b]] as const) {
        const res = await request(app).post('/api/v1/treatment-plans').set(bearer(tenant.token)).send({ patient_id: numbers[key].patientId, title: 'Plan' });
        expect(res.status).toBe(201);
        numbers[key].plan = res.body.data.plan_number;
      }
      expect([numbers.a.plan, numbers.b.plan]).toEqual(['TP-00001', 'TP-00001']);
    });

    it('keeps counting per organisation: the second patient of A is P-00002, B is untouched', async () => {
      const res = await registerPatient(a, '+966500000333');
      expect(res.status).toBe(201);
      expect(res.body.data.patient_number).toBe('P-00002');
      const next = await registerPatient(b, '+966500000444');
      expect(next.body.data.patient_number).toBe('P-00002');
    });

    it('books a regular appointment from the same per-organisation counter', async () => {
      // A booking (not a walk-in) takes the organisation's next number: APT-00002 in A, while B stays at APT-00001.
      const day = new Date();
      day.setUTCDate(day.getUTCDate() + 7);
      const weekday = day.getUTCDay();
      await prisma.workingHours.create({ data: { branch_id: a.branchId, day_of_week: weekday, start_time: '08:00', end_time: '18:00' } });
      await prisma.providerSchedule.create({ data: { user_id: a.userId, branch_id: a.branchId, day_of_week: weekday, start_time: '08:00', end_time: '18:00', slot_duration: 30 } });
      const res = await request(app).post('/api/v1/appointments').set(bearer(a.token)).send({
        patient_id: numbers.a.patientId, provider_id: a.userId, date: day.toISOString().slice(0, 10), start_time: '10:00',
      });
      expect(res.status).toBe(201);
      expect(res.body.data.appointment_number).toBe('APT-00002');
      expect(await prisma.appointment.count({ where: { organization_id: b.organizationId } })).toBe(1);
    });
  });

  describe('in the database', () => {
    /** Prisma's unique-constraint failure. */
    const UNIQUE_VIOLATION = { code: 'P2002' };

    it('fills organization_id from the branch on insert, whatever the writer sends', async () => {
      const patient = await prisma.patient.create({
        data: { branch_id: b.branchId, organization_id: a.organizationId, patient_number: 'P-FILL-1', first_name: 'Omar', last_name: 'Beta', phone: '+966500000555' },
      });
      expect(patient.organization_id).toBe(b.organizationId);
      const updated = await prisma.patient.update({ where: { id: patient.id }, data: { organization_id: a.organizationId } });
      expect(updated.organization_id).toBe(b.organizationId);
      // A fixture that names only the branch (every existing writer) gets the organisation too.
      for (const table of ['patients', 'appointments', 'encounters', 'treatment_plans']) {
        const [row] = await prisma.$queryRawUnsafe<{ missing: number; wrong: number }[]>(
          `SELECT count(*) FILTER (WHERE t.organization_id IS NULL)::int AS missing,
                  count(*) FILTER (WHERE t.organization_id <> br.organization_id)::int AS wrong
             FROM "${table}" t JOIN branches br ON br.id = t.branch_id`
        );
        expect({ table, ...row }).toEqual({ table, missing: 0, wrong: 0 });
      }
    });

    it('refuses a patient number already used in the same organisation (even in another of its branches)', async () => {
      const north = await prisma.branch.create({ data: { organization_id: a.organizationId, name: 'Alpha North', code: 'NORTH' } });
      const duplicate = prisma.patient.create({ data: { branch_id: north.id, patient_number: 'P-00001', first_name: 'Dup', last_name: 'Licate', phone: '+966500000666' } });
      await expect(duplicate).rejects.toMatchObject(UNIQUE_VIOLATION);
    });

    it('refuses an appointment, visit or plan number already used in the same organisation', async () => {
      const visit = await prisma.encounter.findFirstOrThrow({ where: { organization_id: a.organizationId } });
      const appointment = await prisma.appointment.findFirstOrThrow({ where: { organization_id: a.organizationId, appointment_number: 'APT-00001' } });
      const base = { branch_id: a.branchId, patient_id: visit.patient_id, provider_id: a.userId, created_by: a.userId };
      await expect(
        prisma.appointment.create({ data: { ...base, appointment_number: 'APT-00001', date: appointment.date, start_time: '15:00', end_time: '15:30', duration: 30 } }),
      ).rejects.toMatchObject(UNIQUE_VIOLATION);
      await expect(prisma.encounter.create({ data: { ...base, encounter_number: 'ENC-00001', encounter_date: new Date() } })).rejects.toMatchObject(UNIQUE_VIOLATION);
      await expect(
        prisma.treatmentPlan.create({ data: { branch_id: a.branchId, patient_id: visit.patient_id, provider_id: a.userId, plan_number: 'TP-00001', title: 'Dup' } }),
      ).rejects.toMatchObject(UNIQUE_VIOLATION);
    });

    it('accepts the same numbers in another organisation', async () => {
      const other = await seedTenant(app, 'Gamma');
      const patient = await prisma.patient.create({ data: { branch_id: other.branchId, patient_number: 'P-00001', first_name: 'G', last_name: 'One', phone: '+966500000777' } });
      const base = { branch_id: other.branchId, patient_id: patient.id, provider_id: other.userId, created_by: other.userId };
      await prisma.appointment.create({ data: { ...base, appointment_number: 'APT-00001', date: new Date(), start_time: '15:00', end_time: '15:30', duration: 30 } });
      await prisma.encounter.create({ data: { ...base, encounter_number: 'ENC-00001', encounter_date: new Date() } });
      await prisma.treatmentPlan.create({ data: { branch_id: other.branchId, patient_id: patient.id, provider_id: other.userId, plan_number: 'TP-00001', title: 'Plan' } });
      expect(await prisma.patient.count({ where: { patient_number: 'P-00001' } })).toBe(3);
    });
  });

  /** The data step of the migration: each organisation's appointment counter starts after its highest existing number. */
  describe('migration tenant_numbering: appointment counter data step', () => {
    const dataStep = (): string => {
      const dir = path.join(__dirname, '../../prisma/migrations');
      const folder = fs.readdirSync(dir).find((f) => f.endsWith('_tenant_numbering'));
      if (!folder) throw new Error('tenant_numbering migration not found');
      const sql = fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
      return sql
        .slice(sql.indexOf('-- 6. Appointment numbers'))
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('--'))
        .join('\n')
        .trim()
        .replace(/;$/, '');
    };
    const counter = async (organization_id: string) =>
      (await prisma.sequenceCounter.findUnique({ where: { organization_id_name: { organization_id, name: 'appointments' } } }))?.value;

    it('seeds the counter from the highest existing number per organisation, never lowering it, and booking continues from there', async () => {
      const delta = await seedTenant(app, 'Delta');
      const patient = await prisma.patient.create({ data: { branch_id: delta.branchId, patient_number: 'P-D-1', first_name: 'D', last_name: 'One', phone: '+966500000888' } });
      const base = { branch_id: delta.branchId, patient_id: patient.id, provider_id: delta.userId, created_by: delta.userId, date: new Date(), duration: 30 };
      // Numbers issued by the old database-wide sequence: not contiguous inside one organisation.
      await prisma.appointment.create({ data: { ...base, appointment_number: 'APT-00041', start_time: '09:00', end_time: '09:30' } });
      await prisma.appointment.create({ data: { ...base, appointment_number: 'APT-00007', start_time: '10:00', end_time: '10:30' } });
      await prisma.sequenceCounter.deleteMany({ where: { name: 'appointments' } });

      await prisma.$executeRawUnsafe(dataStep());
      expect(await counter(delta.organizationId)).toBe(41);
      expect(await counter(a.organizationId)).toBe(2);
      expect(await counter(b.organizationId)).toBe(1);

      // Re-running never lowers a counter that moved on.
      await prisma.sequenceCounter.update({ where: { organization_id_name: { organization_id: delta.organizationId, name: 'appointments' } }, data: { value: 50 } });
      await prisma.$executeRawUnsafe(dataStep());
      expect(await counter(delta.organizationId)).toBe(50);

      await prisma.sequenceCounter.update({ where: { organization_id_name: { organization_id: delta.organizationId, name: 'appointments' } }, data: { value: 41 } });
      const walkIn = await request(app).post('/api/v1/encounters').set(bearer(delta.token)).send({ patient_id: patient.id });
      expect(walkIn.status).toBe(201);
      const created = await prisma.appointment.findUniqueOrThrow({ where: { id: walkIn.body.data.appointment_id } });
      expect(created.appointment_number).toBe('APT-00042');
    });
  });
});
