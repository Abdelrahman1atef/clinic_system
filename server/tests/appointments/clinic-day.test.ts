import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { msg } from '../setup/i18n';
import { addDays, nowInZone } from '../../src/shared/time';

/**
 * Audit G12: the waitlist's expiry and a branch's "upcoming appointments" used the UTC day as today. A clinic whose day is not the UTC day (east of it
 * after midnight, west of it before) lost waitlist entries a day early, or was told a branch was free while it still had today's appointments. Both now
 * use the clinic's own day. The two zones below are 14 hours east and 11 hours west of UTC: at any moment at least one of them is on a different calendar
 * day from UTC, so at any moment one of these cases separates the two readings.
 */
describe('"today" is the clinic\'s day (audit G12)', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let providerId: string;
  let n = 0;
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const ZONES = ['Pacific/Kiritimati', 'Pacific/Pago_Pago'];

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    patientId = (await seedBranchCalendar(ctx)).patient.id;
    providerId = (await seedProvider(app, ctx)).id;
  });
  afterAll(disconnectDb);

  const inZone = (timezone: string) => prisma.organization.update({ where: { id: ctx.organizationId }, data: { timezone } });

  describe('waitlist expiry', () => {
    it.each(ZONES)('keeps an entry whose preferred date is the clinic\'s today and expires one from the clinic\'s yesterday (%s)', async (zone) => {
      await inZone(zone);
      const today = nowInZone(zone).date;
      const entry = (preferred: string) =>
        prisma.waitlistEntry.create({ data: { branch_id: ctx.branchId, patient_id: patientId, preferred_date: day(preferred), status: 'waiting', notes: `zone ${zone}` } });
      const keep = await entry(today);
      const gone = await entry(addDays(today, -1));
      const res = await request(app).get('/api/v1/waitlist').set(bearer(token));
      expect(res.status).toBe(200);
      expect((await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: keep.id } })).status).toBe('waiting');
      expect((await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: gone.id } })).status).toBe('expired');
    });
  });

  describe('deleting a branch', () => {
    const emptyBranch = async () => {
      n += 1;
      return prisma.branch.create({ data: { organization_id: ctx.organizationId, name: `Spare ${n}`, code: `SP${n}` } });
    };
    const appointmentOn = (branchId: string, iso: string) =>
      prisma.appointment.create({
        data: {
          branch_id: branchId, patient_id: patientId, provider_id: providerId, appointment_number: `APT-G12-${(n += 1)}`, date: day(iso),
          start_time: '10:00', end_time: '10:30', duration: 30, created_by: ctx.userId,
        },
      });

    it.each(ZONES)('is refused while an appointment is on the clinic\'s today (%s)', async (zone) => {
      await inZone(zone);
      const branch = await emptyBranch();
      await appointmentOn(branch.id, nowInZone(zone).date);
      const res = await request(app).delete(`/api/v1/branches/${branch.id}`).set(bearer(token));
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('errors.branch_in_use'));
    });

    it.each(ZONES)('is allowed when the only appointment was on the clinic\'s yesterday (%s)', async (zone) => {
      await inZone(zone);
      const branch = await emptyBranch();
      await appointmentOn(branch.id, addDays(nowInZone(zone).date, -1));
      const res = await request(app).delete(`/api/v1/branches/${branch.id}`).set(bearer(token));
      expect(res.status).toBe(200);
    });
  });
});
