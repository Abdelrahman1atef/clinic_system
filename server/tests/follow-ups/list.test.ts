import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import {
  clearVisits, createAppointment, createVisit, dayFromToday, listFollowUps, rowsOf, seedIntakeContext, today, type IntakeContext,
} from './fixtures';

/** data-model *Response shapes* `FollowUpRow` — a row carries these keys and nothing else (FR-014, SC-004). */
const ROW_KEYS = ['booking', 'follow_up_date', 'follow_up_notes', 'id', 'kind', 'overdue', 'patient', 'provider'];
const PATIENT_KEYS = ['first_name', 'first_name_ar', 'id', 'last_name', 'last_name_ar', 'patient_number', 'phone'];
const PROVIDER_KEYS = ['first_name', 'id', 'last_name'];

/** MVP v1.15 §9 rule 19, §21 cases 12–14 — the follow-up list (020 US3, research R7). */
describe('GET /follow-ups', () => {
  let ctx: IntakeContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedIntakeContext(app);
  });
  afterAll(disconnectDb);
  beforeEach(clearVisits);

  it('lists a completed visit whose follow-up was requested, with patient, provider, date, note and no booking', async () => {
    const visit = await createVisit(ctx, { followUpDate: dayFromToday(7), followUpNotes: 'Review the filling' });
    await createVisit(ctx, { status: 'in_progress', patientId: ctx.otherPatientId });
    await createVisit(ctx, { status: 'cancelled', patientId: ctx.otherPatientId });
    await createVisit(ctx, { followUp: false, patientId: ctx.otherPatientId });

    const res = await listFollowUps(app, ctx.receptionistToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ total: 1, skip: 0, take: 20 });
    expect(res.body.data.items).toEqual([
      {
        kind: 'follow_up',
        id: visit.id,
        follow_up_date: dayFromToday(7),
        follow_up_notes: 'Review the filling',
        overdue: false,
        patient: { id: ctx.patientId, patient_number: 'P-INT-1', first_name: 'P-INT-1', last_name: 'Patient', first_name_ar: null, last_name_ar: null, phone: '+966500003001' },
        provider: { id: ctx.doctorId, first_name: 'doctor', last_name: 'User' },
        booking: null,
      },
    ]);
  });

  it('returns only the keys of FollowUpRow: no complaint, note, finding or other visit content', async () => {
    await createVisit(ctx);
    const res = await listFollowUps(app, ctx.receptionistToken);
    const [row] = res.body.data.items;
    expect(Object.keys(row).sort()).toEqual(ROW_KEYS);
    expect(Object.keys(row.patient).sort()).toEqual(PATIENT_KEYS);
    expect(Object.keys(row.provider).sort()).toEqual(PROVIDER_KEYS);
    expect(JSON.stringify(res.body)).not.toMatch(/clinical|Toothache|caries|chief_complaint|encounter_number|diagnos|procedure/i);
  });

  describe('booking state', () => {
    it('is the earliest scheduled or confirmed appointment with that provider dated today or later', async () => {
      await createVisit(ctx);
      const later = await createAppointment(ctx, { status: 'confirmed', date: dayFromToday(9), startTime: '10:00' });
      const earliest = await createAppointment(ctx, { status: 'scheduled', date: dayFromToday(3), startTime: '11:30' });
      const [row] = await rowsOf(app, ctx.receptionistToken);
      expect(row.booking).toEqual({ appointment_id: earliest.id, date: dayFromToday(3), start_time: '11:30' });
      expect(later.id).not.toBe(earliest.id);
    });

    it('counts an appointment of today', async () => {
      await createVisit(ctx);
      const todays = await createAppointment(ctx, { status: 'scheduled', date: today() });
      const [row] = await rowsOf(app, ctx.receptionistToken);
      expect(row.booking).toMatchObject({ appointment_id: todays.id, date: today() });
    });

    it('ignores checked-in, in-progress, completed, cancelled and no-show appointments, past ones, and other providers or patients', async () => {
      await createVisit(ctx);
      for (const status of ['checked_in', 'in_progress', 'completed', 'cancelled', 'no_show'] as const) {
        await createAppointment(ctx, { status, date: dayFromToday(2) });
      }
      await createAppointment(ctx, { status: 'scheduled', date: dayFromToday(-1) });
      await createAppointment(ctx, { status: 'scheduled', date: dayFromToday(2), providerId: ctx.otherDoctorId });
      await createAppointment(ctx, { status: 'scheduled', date: dayFromToday(2), patientId: ctx.otherPatientId });
      const [row] = await rowsOf(app, ctx.receptionistToken);
      expect(row.booking).toBeNull();
    });
  });

  describe('rows that are left out', () => {
    it('drops a follow-up already followed by a later completed visit of the same patient with the same provider', async () => {
      await createVisit(ctx, { followUpNotes: 'first request' });
      const later = await createVisit(ctx, { followUp: false });
      expect(later.status).toBe('completed');
      expect(await rowsOf(app, ctx.receptionistToken)).toEqual([]);
    });

    it('keeps the latest request when the later visit asks for a follow-up again', async () => {
      await createVisit(ctx, { followUpNotes: 'first request' });
      const second = await createVisit(ctx, { followUpNotes: 'second request' });
      const rows = await rowsOf(app, ctx.receptionistToken);
      expect(rows.map((r) => r.id)).toEqual([second.id]);
    });

    it('keeps the row when the later visit is with another provider, is another patient\'s, or is not completed', async () => {
      const visit = await createVisit(ctx);
      await createVisit(ctx, { followUp: false, providerId: ctx.otherDoctorId });
      await createVisit(ctx, { followUp: false, patientId: ctx.otherPatientId });
      await createVisit(ctx, { followUp: false, status: 'in_progress' });
      await createVisit(ctx, { followUp: false, status: 'cancelled' });
      expect((await rowsOf(app, ctx.receptionistToken)).map((r) => r.id)).toEqual([visit.id]);
    });

    it('leaves out inactive and deceased patients', async () => {
      const deceased = await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: 'P-FU-DEAD', first_name: 'Late', last_name: 'Patient', phone: '+966500003009', status: 'deceased' },
      });
      await createVisit(ctx, { patientId: ctx.inactivePatientId });
      await createVisit(ctx, { patientId: deceased.id });
      const kept = await createVisit(ctx);
      expect((await rowsOf(app, ctx.receptionistToken)).map((r) => r.id)).toEqual([kept.id]);
    });

    it('leaves out rows more than 12 months past their date, and lists them with older=true', async () => {
      const recent = await createVisit(ctx, { followUpDate: dayFromToday(-300), visitDate: dayFromToday(-330) });
      const old = await createVisit(ctx, { patientId: ctx.otherPatientId, followUpDate: dayFromToday(-400), visitDate: dayFromToday(-430) });
      expect((await rowsOf(app, ctx.receptionistToken)).map((r) => r.id)).toEqual([recent.id]);

      const withOlder = await listFollowUps(app, ctx.receptionistToken, '?older=true');
      expect(withOlder.body.data.total).toBe(2);
      expect((withOlder.body.data.items as { id: string }[]).map((r) => r.id)).toEqual([old.id, recent.id]);
      expect(await prisma.encounter.count({ where: { id: old.id } })).toBe(1);
    });

    it('measures a row without a date from its visit', async () => {
      const recent = await createVisit(ctx, { followUpDate: null, visitDate: dayFromToday(-300) });
      const old = await createVisit(ctx, { patientId: ctx.otherPatientId, followUpDate: null, visitDate: dayFromToday(-400) });
      expect((await rowsOf(app, ctx.receptionistToken)).map((r) => r.id)).toEqual([recent.id]);
      expect((await rowsOf(app, ctx.receptionistToken, '?older=true')).map((r) => r.id).sort()).toEqual([old.id, recent.id].sort());
    });
  });

  describe('order', () => {
    it('sorts by follow-up date, rows without a date last, then by patient name; a past date is overdue', async () => {
      const zed = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-FU-Z', first_name: 'Zed', last_name: 'Zaki', phone: '+966500003011' } });
      const amal = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-FU-A', first_name: 'Amal', last_name: 'Aziz', phone: '+966500003012' } });
      const noDate = await createVisit(ctx, { followUpDate: null });
      const future = await createVisit(ctx, { patientId: ctx.otherPatientId, followUpDate: dayFromToday(10) });
      const overdue = await createVisit(ctx, { patientId: zed.id, followUpDate: dayFromToday(-5), providerId: ctx.otherDoctorId });
      const sameDayZ = await createVisit(ctx, { patientId: zed.id, followUpDate: dayFromToday(3) });
      const sameDayA = await createVisit(ctx, { patientId: amal.id, followUpDate: dayFromToday(3) });
      const dueToday = await createVisit(ctx, { patientId: amal.id, followUpDate: today(), providerId: ctx.otherDoctorId });

      const rows = await rowsOf(app, ctx.receptionistToken);
      expect(rows.map((r) => r.id)).toEqual([overdue.id, dueToday.id, sameDayA.id, sameDayZ.id, future.id, noDate.id]);
      expect(rows.map((r) => r.overdue)).toEqual([true, false, false, false, false, false]);
      expect(rows[5]).toMatchObject({ follow_up_date: null, overdue: false });
    });
  });

  describe('filters and pages', () => {
    it('filters by provider and by not booked', async () => {
      const mine = await createVisit(ctx);
      const theirs = await createVisit(ctx, { patientId: ctx.otherPatientId, providerId: ctx.otherDoctorId });
      await createAppointment(ctx, { status: 'scheduled', date: dayFromToday(4) });

      expect((await rowsOf(app, ctx.receptionistToken, `?provider_id=${ctx.otherDoctorId}`)).map((r) => r.id)).toEqual([theirs.id]);
      expect((await rowsOf(app, ctx.receptionistToken, `?provider_id=${ctx.doctorId}`)).map((r) => r.id)).toEqual([mine.id]);

      const notBooked = await listFollowUps(app, ctx.receptionistToken, '?not_booked=true');
      expect(notBooked.body.data.total).toBe(1);
      expect((notBooked.body.data.items as { id: string }[]).map((r) => r.id)).toEqual([theirs.id]);
      expect((await rowsOf(app, ctx.receptionistToken, '?not_booked=false')).length).toBe(2);
    });

    it('paginates with skip and take and reports the whole total', async () => {
      const patients = [];
      for (let i = 0; i < 5; i += 1) {
        patients.push(await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-FU-P${Date.now()}-${i}`, first_name: `Page${i}`, last_name: 'Patient', phone: `+96650000302${i}` } }));
      }
      const visits = [];
      for (let i = 0; i < 5; i += 1) visits.push(await createVisit(ctx, { patientId: patients[i].id, followUpDate: dayFromToday(i + 1) }));

      const first = await listFollowUps(app, ctx.receptionistToken, '?take=2');
      expect(first.body.data).toMatchObject({ total: 5, skip: 0, take: 2 });
      expect((first.body.data.items as { id: string }[]).map((r) => r.id)).toEqual([visits[0].id, visits[1].id]);

      const last = await listFollowUps(app, ctx.receptionistToken, '?skip=4&take=2');
      expect(last.body.data).toMatchObject({ total: 5, skip: 4, take: 2 });
      expect((last.body.data.items as { id: string }[]).map((r) => r.id)).toEqual([visits[4].id]);
    });

    it('refuses an invalid query (400)', async () => {
      expect((await listFollowUps(app, ctx.receptionistToken, '?provider_id=not-a-uuid')).status).toBe(400);
      expect((await listFollowUps(app, ctx.receptionistToken, '?take=101')).status).toBe(400);
      expect((await listFollowUps(app, ctx.receptionistToken, '?older=maybe')).status).toBe(400);
    });
  });

  describe('access (FR-015)', () => {
    it('shows a doctor only their own rows and ignores another provider_id', async () => {
      const mine = await createVisit(ctx);
      await createVisit(ctx, { patientId: ctx.otherPatientId, providerId: ctx.otherDoctorId });
      expect((await rowsOf(app, ctx.doctorToken)).map((r) => r.id)).toEqual([mine.id]);
      expect((await rowsOf(app, ctx.doctorToken, `?provider_id=${ctx.otherDoctorId}`)).map((r) => r.id)).toEqual([mine.id]);
    });

    it('shows the owner and the receptionist every provider\'s rows', async () => {
      await createVisit(ctx);
      await createVisit(ctx, { patientId: ctx.otherPatientId, providerId: ctx.otherDoctorId });
      expect((await rowsOf(app, ctx.ownerToken)).length).toBe(2);
      expect((await rowsOf(app, ctx.receptionistToken)).length).toBe(2);
    });

    it('refuses the assistant and the accountant (403)', async () => {
      for (const token of [ctx.assistantToken, ctx.accountantToken]) {
        const res = await listFollowUps(app, token);
        expect(res.status).toBe(403);
        expect(res.body.message).toBe(msg('errors.forbidden'));
      }
    });

    it('gives the receptionist no way into the visit itself', async () => {
      const visit = await createVisit(ctx);
      const res = await request(app).get(`/api/v1/encounters/${visit.id}`).set(bearer(ctx.receptionistToken));
      expect(res.status).toBe(403);
      expect((await request(app).get('/api/v1/encounters').set(bearer(ctx.receptionistToken))).status).toBe(403);
    });

    it('keeps other organisations\' rows out', async () => {
      const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Foreign Clinic' } });
      const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Foreign', code: 'FOR', is_main: true } });
      const patient = await prisma.patient.create({ data: { branch_id: branch.id, patient_number: 'P-FU-FOREIGN', first_name: 'Foreign', last_name: 'Patient', phone: '+966500003030' } });
      const role = await prisma.role.create({ data: { organization_id: organization.id, name: 'Doctor', slug: 'doctor', is_system: true } });
      const provider = await prisma.user.create({
        data: {
          organization_id: organization.id, branch_id: branch.id, email: 'foreign-doctor@test.clinic', password_hash: 'x', first_name: 'Foreign', last_name: 'Doctor',
          is_provider: true, user_roles: { create: [{ role_id: role.id }] },
        },
      });
      await prisma.encounter.create({
        data: {
          branch_id: branch.id, patient_id: patient.id, provider_id: provider.id, created_by: provider.id, encounter_number: 'ENC-FU-FOREIGN',
          encounter_date: new Date(), status: 'completed', follow_up_needed: true,
        },
      });
      expect(await rowsOf(app, ctx.ownerToken)).toEqual([]);
    });
  });
});
