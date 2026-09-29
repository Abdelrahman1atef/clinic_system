import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { msg } from '../setup/i18n';
import type { WaitlistStatus } from '@prisma/client';
import { startAudit, waitForAudit } from '../setup/audit';

/** 015 R10 / spec §8 rule 13: booking from a waitlist entry (S007-8, FR-004, FR-008). */
describe('appointments: booking from the waitlist', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  const sunday = nextDate(0, 3);

  const entry = (status: WaitlistStatus = 'waiting', patient = patientId) =>
    prisma.waitlistEntry.create({ data: { branch_id: ctx.branchId, patient_id: patient, provider_id: provider.id, status } });
  const book = (body: Record<string, unknown>, as = token) =>
    request(app).post('/api/v1/appointments').set(bearer(as)).send({ patient_id: patientId, provider_id: provider.id, date: sunday, ...body });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    patientId = (await seedBranchCalendar(ctx)).patient.id;
    provider = await seedProvider(app, ctx);
    await startAudit();
  });
  afterAll(disconnectDb);

  it('books a waiting entry: entry booked with the appointment id, one audit entry per record', async () => {
    const waiting = await entry();
    const res = await book({ start_time: '09:00', waitlist_id: waiting.id });
    expect(res.status).toBe(201);
    const after = await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: waiting.id } });
    expect(after).toMatchObject({ status: 'booked', appointment_id: res.body.data.id });

    const created = await waitForAudit({ entity_type: 'appointment', entity_id: res.body.data.id, action: 'create' });
    const waitlistLog = await waitForAudit({ entity_type: 'waitlist_entry', entity_id: waiting.id, action: 'update' });
    expect(created).toBeDefined();
    expect(waitlistLog.changes).toMatchObject({ status: { before: 'waiting', after: 'booked' }, appointment_id: { before: null, after: res.body.data.id } });
  });

  it('books a contacted entry', async () => {
    const contacted = await entry('contacted');
    expect((await book({ start_time: '09:30', waitlist_id: contacted.id })).status).toBe(201);
    expect((await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: contacted.id } })).status).toBe('booked');
  });

  it('refuses booked and expired entries with 409 and creates no appointment', async () => {
    const before = await prisma.appointment.count();
    for (const status of ['booked', 'expired'] as const) {
      const closed = await entry(status);
      const res = await book({ start_time: '10:00', waitlist_id: closed.id });
      expect(res.status).toBe(409);
      expect(res.body.message ?? res.body.error).toBeDefined();
      expect(JSON.stringify(res.body)).toContain(msg('errors.waitlist_not_bookable'));
    }
    expect(await prisma.appointment.count()).toBe(before);
  });

  it('refuses an entry of another patient', async () => {
    const other = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-WL-2', first_name: 'Omar', last_name: 'Ali', phone: '+966500001001' } });
    const foreign = await entry('waiting', other.id);
    const before = await prisma.appointment.count();
    expect((await book({ start_time: '10:00', waitlist_id: foreign.id })).status).toBe(409);
    expect(await prisma.appointment.count()).toBe(before);
  });

  it('needs appointments:update as well as create', async () => {
    const createOnly = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Create only', slug: 'create-only' } });
    const perm = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'appointments', action: 'create' } } });
    await prisma.rolePermission.create({ data: { role_id: createOnly.id, permission_id: perm.id, scope: 'all' } });
    const bcrypt = await import('bcryptjs');
    const { ADMIN_PASSWORD } = await import('../setup/auth');
    await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'create-only@test.clinic', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Cara', last_name: 'Create', user_roles: { create: [{ role_id: createOnly.id }] },
      },
    });
    const limited = await loginAs(app, 'create-only@test.clinic');
    const waiting = await entry();
    expect((await book({ start_time: '10:00', waitlist_id: waiting.id }, limited)).status).toBe(403);
    expect((await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: waiting.id } })).status).toBe('waiting');
    // without a waitlist entry the same role can still book
    expect((await book({ start_time: '10:00' }, limited)).status).toBe(201);
  });

  it('leaves the entry untouched when the booking conflicts', async () => {
    const waiting = await entry();
    const clash = await book({ start_time: '10:00', waitlist_id: waiting.id });
    expect(clash.status).toBe(409); // 10:00 is taken by the previous test
    expect((await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: waiting.id } })).status).toBe('waiting');
  });

  it('ignores rescheduled_from in the body', async () => {
    const someone = await prisma.appointment.findFirstOrThrow();
    const res = await book({ start_time: '11:00', rescheduled_from: someone.id });
    expect(res.status).toBe(201);
    expect(res.body.data.rescheduled_from).toBeNull();
  });

  it('returns the booked appointment with the waitlist list', async () => {
    const list = await request(app).get('/api/v1/waitlist').set(bearer(token));
    const booked = (list.body.data as { status: string; appointment: { appointment_number: string; start_time: string } | null }[]).filter((e) => e.status === 'booked' && e.appointment);
    expect(booked.length).toBeGreaterThan(0);
    expect(booked[0].appointment).toMatchObject({ appointment_number: expect.stringMatching(/^APT-\d{5}$/), start_time: expect.any(String) });
    const waiting = (list.body.data as { status: string; appointment: unknown }[]).find((e) => e.status === 'waiting');
    expect(waiting?.appointment).toBeNull();
  });
});
