import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, loginAs } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { parseDate } from '../../src/shared/time';
import { registerAlertSource, type AlertItem } from '../../src/modules/user/user.alerts';
import { createAppointment, dayFromToday, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

let encounterSeq = 0;

/**
 * 021 US17 (FR-110; MVP v1.16 §6 rule 12, research R32): the bell's alerts are worked out from existing data each time
 * they are read — patients waiting for the caller (providers), follow-ups due within 7 days (Encounters Read with its
 * scope) — and only from data the caller may read. Nothing is stored. US19 adds `coverage_*` and US11 `recall_due`
 * through the same registry.
 */
describe('GET /users/me/alerts', () => {
  let ctx: CycleContext;
  const ids = {} as Record<string, string>;
  const alerts = (token: string) => request(app).get('/api/v1/users/me/alerts').set(bearer(token));
  const kinds = (items: AlertItem[]) => items.map((i) => i.kind);

  const completedVisit = async (opts: { providerId: string; patientId: string; followUpDate?: string | null; needed?: boolean; startedAt?: Date; status?: 'completed' | 'in_progress' }) => {
    encounterSeq += 1;
    const visit = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: opts.patientId, provider_id: opts.providerId, created_by: opts.providerId,
        encounter_number: `ENC-ALERT-${encounterSeq}`, encounter_date: parseDate(dayFromToday(-10)),
        start_time: opts.startedAt ?? new Date(Date.now() - 10 * 86_400_000), status: opts.status ?? 'completed',
        follow_up_needed: opts.needed ?? true, follow_up_date: opts.followUpDate ? parseDate(opts.followUpDate) : null,
      },
    });
    return visit.id;
  };

  let patientSeq = 0;
  const patient = async (label: string) => {
    patientSeq += 1;
    const phone = `+96650000${String(7300 + patientSeq)}`;
    return (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-ALERT-${label}`, first_name: label, last_name: 'Patient', phone } })).id;
  };

  /** A provider whose only role holds exactly these grants (a custom role). */
  const providerWith = async (label: string, grants: [string, string][]) => {
    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: label, slug: label } });
    for (const [resource, action] of grants) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource, action } } });
      await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: permission.id, scope: 'own' } });
    }
    const email = `${label}@test.clinic`;
    const user = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: label, last_name: 'Provider', is_provider: true, user_roles: { create: [{ role_id: role.id }] },
      },
    });
    return { id: user.id, token: await loginAs(app, email) };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    ids.waiting = (await createAppointment(ctx, { status: 'checked_in', startTime: '09:00', checkInTime: new Date(Date.now() - 5 * 60_000) })).id;
    ids.waitingLong = (await createAppointment(ctx, { status: 'checked_in', startTime: '09:30', patientId: ctx.otherPatientId, checkInTime: new Date(Date.now() - 25 * 60_000) })).id;
    await createAppointment(ctx, { status: 'scheduled', startTime: '10:00' });
    await createAppointment(ctx, { status: 'checked_in', startTime: '10:00', date: dayFromToday(-1) });
    ids.otherWaiting = (await createAppointment(ctx, { status: 'checked_in', startTime: '10:30', providerId: ctx.otherDoctor.id })).id;

    // Sara is booked with the doctor today (she is waiting), so her own follow-ups with him need no alert: use Lina.
    ids.lina = (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: 'P-ALERT-LINA', first_name: 'Lina', last_name: 'Saad', first_name_ar: 'لينا', last_name_ar: 'سعد', phone: '+966500007200' },
      })
    ).id;
    ids.due = await completedVisit({ providerId: ctx.doctor.id, patientId: ids.lina, followUpDate: dayFromToday(3) });
    ids.dueToday = await completedVisit({ providerId: ctx.otherDoctor.id, patientId: ctx.otherPatientId, followUpDate: today() });
    // Each left out for its own reason (a patient of its own, with no booking and no other visit).
    await completedVisit({ providerId: ctx.doctor.id, patientId: await patient('Later'), followUpDate: dayFromToday(8) });
    await completedVisit({ providerId: ctx.doctor.id, patientId: await patient('Overdue'), followUpDate: dayFromToday(-1) });
    await completedVisit({ providerId: ctx.doctor.id, patientId: await patient('NotNeeded'), followUpDate: dayFromToday(2), needed: false });
    await completedVisit({ providerId: ctx.doctor.id, patientId: await patient('Open'), followUpDate: dayFromToday(2), status: 'in_progress' });
    // Done: a later completed visit with the same doctor.
    const donePatient = await patient('Done');
    await completedVisit({ providerId: ctx.doctor.id, patientId: donePatient, followUpDate: dayFromToday(2) });
    await completedVisit({ providerId: ctx.doctor.id, patientId: donePatient, needed: false, startedAt: new Date(Date.now() - 86_400_000) });
    // Booked: an appointment with the same doctor from today on.
    const bookedPatient = await patient('Booked');
    await completedVisit({ providerId: ctx.doctor.id, patientId: bookedPatient, followUpDate: dayFromToday(2) });
    await createAppointment(ctx, { status: 'scheduled', date: dayFromToday(2), startTime: '11:00', patientId: bookedPatient });
  });
  afterAll(disconnectDb);

  it('lists the patients waiting for a provider and the follow-ups due this week, most urgent first', async () => {
    const res = await alerts(ctx.doctor.token);
    expect(res.status).toBe(200);
    const { count, items } = res.body.data as { count: number; items: AlertItem[] };
    expect(count).toBe(3);
    expect(kinds(items)).toEqual(['waiting', 'waiting', 'follow_up_due']);

    const [long, recent, due] = items;
    expect(long).toMatchObject({ kind: 'waiting', severity: 'warning', title_key: 'alerts.waiting', link: '/today', params: { name: 'Omar Hasan', appointment_id: ids.waitingLong } });
    expect(long.params.minutes).toBeGreaterThanOrEqual(25);
    expect(recent).toEqual({
      kind: 'waiting', severity: 'info', title_key: 'alerts.waiting', link: '/today',
      params: { name: 'Sara Ali', name_ar: 'سارة علي', minutes: expect.any(Number), appointment_id: ids.waiting },
    });
    expect(due).toEqual({
      kind: 'follow_up_due', severity: 'info', title_key: 'alerts.follow_up_due', link: `/encounters/${ids.due}`,
      params: { name: 'Lina Saad', name_ar: 'لينا سعد', date: dayFromToday(3), encounter_id: ids.due },
    });
  });

  it("keeps each provider to their own: the other doctor's waiting patient and today's follow-up (warning)", async () => {
    const { items } = (await alerts(ctx.otherDoctor.token)).body.data as { items: AlertItem[] };
    expect(items.map((i) => [i.kind, i.severity, i.link])).toEqual([
      ['follow_up_due', 'warning', `/encounters/${ids.dueToday}`],
      ['waiting', 'info', '/today'],
    ]);
  });

  it('gives a full-scope reader every follow-up due, and no waiting alert when nobody waits for them', async () => {
    const { items } = (await alerts(ctx.ownerToken)).body.data as { items: AlertItem[] };
    expect(items.map((i) => i.link).sort()).toEqual([`/encounters/${ids.dueToday}`, `/encounters/${ids.due}`].sort());
    expect(kinds(items)).not.toContain('waiting');
  });

  it('shows nothing the caller may not read', async () => {
    // The receptionist is no provider and has no Encounters Read; the accountant reads neither appointments nor visits.
    expect((await alerts(ctx.receptionist.token)).body.data).toEqual({ count: 0, items: [] });
    expect((await alerts(ctx.accountant.token)).body.data).toEqual({ count: 0, items: [] });

    const noAppointments = await providerWith('alerts_no_appointments', [['encounters', 'read']]);
    await createAppointment(ctx, { status: 'checked_in', startTime: '12:00', providerId: noAppointments.id, patientId: ctx.otherPatientId });
    await completedVisit({ providerId: noAppointments.id, patientId: ctx.patientId, followUpDate: dayFromToday(1) });
    expect(kinds((await alerts(noAppointments.token)).body.data.items)).toEqual(['follow_up_due']);

    const noEncounters = await providerWith('alerts_no_encounters', [['appointments', 'read']]);
    await createAppointment(ctx, { status: 'checked_in', startTime: '12:30', providerId: noEncounters.id });
    await completedVisit({ providerId: noEncounters.id, patientId: ctx.otherPatientId, followUpDate: dayFromToday(1) });
    expect(kinds((await alerts(noEncounters.token)).body.data.items)).toEqual(['waiting']);
  });

  it('stores nothing: no notification row, no audit entry', async () => {
    const before = await prisma.auditLog.count();
    await alerts(ctx.doctor.token);
    await alerts(ctx.doctor.token);
    await new Promise((r) => setTimeout(r, 400));
    expect(await prisma.auditLog.count()).toBe(before);
  });

  it('stays open to the sources of later stories (coverage, recalls), filtered by their grant; a failing source is skipped', async () => {
    // A stand-in for US19's source; its grant is one the receptionist holds and the accountant does not.
    const unregister = registerAlertSource({
      kind: 'coverage_expiring',
      permission: 'appointments:read',
      load: async () => [{ kind: 'coverage_expiring', severity: 'danger', title_key: 'alerts.coverage_expiring', params: { name: 'Sara Ali' }, link: `/patients/${ctx.patientId}?coverage=1` }],
    });
    const unregisterBroken = registerAlertSource({
      kind: 'recall_due',
      load: async () => {
        throw new Error('source down');
      },
    });
    try {
      const reception = (await alerts(ctx.receptionist.token)).body.data as { count: number; items: AlertItem[] };
      expect(reception).toMatchObject({ count: 1, items: [{ kind: 'coverage_expiring', link: `/patients/${ctx.patientId}?coverage=1` }] });
      expect((await alerts(ctx.accountant.token)).body.data).toEqual({ count: 0, items: [] });
      // Danger sorts first.
      expect(kinds((await alerts(ctx.doctor.token)).body.data.items)[0]).toBe('coverage_expiring');
    } finally {
      unregister();
      unregisterBroken();
    }
    expect((await alerts(ctx.receptionist.token)).body.data).toEqual({ count: 0, items: [] });
  });

  it('refuses anonymous callers', async () => {
    expect((await request(app).get('/api/v1/users/me/alerts')).status).toBe(401);
  });
});
