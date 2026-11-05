import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, createUserWithRoles, bearer, type SeededContext } from '../setup/auth';
import { outbox } from '../../src/shared/mailer';
import { bustStatus } from '../../src/shared/tenant-status';
import * as dataRequestService from '../../src/modules/data-request/data-request.service';
import * as notificationService from '../../src/modules/notification/notification.service';
import { dateInZone } from '../../src/shared/time';

/**
 * 034 (T014; MVP v1.30 §25 L11): the register of data-subject requests — Owners and Admins, due in 30 days, one
 * extension with a reason, refusal only with a reason, closed requests stay closed, reminders and overdue flags.
 */
const API = '/api/v1/data-requests';
const DAY = 24 * 60 * 60 * 1000;
let ctx: SeededContext;
let ownerToken: string;
let adminToken: string;
let doctorToken: string;
let patientId: string;

const isoDay = (at: Date) => at.toISOString().slice(0, 10);
/**
 * The clinic's own calendar day (its time zone) as a UTC-midnight date, `offset` days away - what the service counts "days left" from. The UTC day is not
 * the same for a few hours every night (Riyadh is UTC+3), so a test that counts days must start from this one, not from `new Date()` (CLN-11 review).
 */
const clinicDay = async (offset = 0) => {
  const { timezone } = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { timezone: true } });
  return new Date(new Date(`${dateInZone(new Date(), timezone)}T00:00:00.000Z`).getTime() + offset * DAY);
};

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  ownerToken = await loginAs(app);
  adminToken = (await createUserWithRoles(app, ctx, ['admin'])).token;
  doctorToken = (await createUserWithRoles(app, ctx, ['doctor'])).token;
  patientId = (await prisma.patient.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, first_name: 'Sara', last_name: 'Ali', patient_number: 'P-0007', phone: '+966500000001' } as never })).id;
});
afterAll(disconnectDb);
beforeEach(async () => {
  outbox.length = 0;
  const keys = await redis.keys('lifecycle:notice:*');
  if (keys.length) await redis.del(...keys);
});

describe('recording', () => {
  it('is for Owners and Admins', async () => {
    expect((await request(app).get(API).set(bearer(doctorToken))).status).toBe(403);
    expect((await request(app).get(API).set(bearer(adminToken))).status).toBe(200);
  });

  it('records a request for a patient, due 30 days after receipt, erasing nothing', async () => {
    const received = await clinicDay(-2);
    const res = await request(app).post(API).set(bearer(adminToken)).send({ patient_id: patientId, type: 'erasure', channel: 'email', received_at: isoDay(received) });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'received', patient_file_number: 'P-0007', patient_name: 'Sara Ali', retention_note: true, can_extend: true, overdue: false, days_left: 28 });
    expect(res.body.data.due_at).toBe(isoDay(new Date(received.getTime() + 30 * DAY)));
    expect(await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).toMatchObject({ first_name: 'Sara', status: 'active' });
    const detail = await request(app).get(`${API}/${res.body.data.id}`).set(bearer(ownerToken));
    expect(detail.body.data.events).toEqual([expect.objectContaining({ action: 'created', to_status: 'received' })]);
    expect(detail.body.data.patient_name_ar).toBeNull();
    // Walk 2026-10-22: the Arabic page showed the English name — the Arabic one travels too.
    await prisma.patient.update({ where: { id: patientId }, data: { first_name_ar: 'سارة', last_name_ar: 'علي' } });
    const again = await request(app).get(`${API}/${res.body.data.id}`).set(bearer(ownerToken));
    expect(again.body.data).toMatchObject({ patient_name: 'Sara Ali', patient_name_ar: 'سارة علي' });
  });

  it('needs a requester when there is no patient, and refuses a future receipt date', async () => {
    expect((await request(app).post(API).set(bearer(ownerToken)).send({ type: 'access', channel: 'phone', received_at: isoDay(await clinicDay()) })).status).toBe(400);
    expect((await request(app).post(API).set(bearer(ownerToken)).send({ requester_name: 'A visitor', type: 'access', channel: 'phone', received_at: isoDay(new Date(Date.now() + 3 * DAY)) })).status).toBe(400);
    expect((await request(app).post(API).set(bearer(ownerToken)).send({ requester_name: 'A visitor', type: 'access', channel: 'phone', received_at: isoDay(await clinicDay()) })).status).toBe(201);
  });

  it('stays open while the clinic is suspended', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'suspended' } });
    await bustStatus(ctx.organizationId);
    expect((await request(app).post(API).set(bearer(ownerToken)).send({ requester_name: 'Late caller', type: 'objection', channel: 'letter', received_at: isoDay(await clinicDay()) })).status).toBe(201);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'active' } });
    await bustStatus(ctx.organizationId);
  });
});

describe('working a request', () => {
  let id: string;
  beforeAll(async () => {
    id = (await request(app).post(API).set(bearer(ownerToken)).send({ requester_name: 'R. Caller', type: 'access', channel: 'in_person', received_at: isoDay(await clinicDay()) })).body.data.id;
  });

  it('extends once, by 30 days, with a reason', async () => {
    const before = (await request(app).get(`${API}/${id}`).set(bearer(ownerToken))).body.data.due_at as string;
    expect((await request(app).post(`${API}/${id}/extend`).set(bearer(ownerToken)).send({})).status).toBe(400);
    const res = await request(app).post(`${API}/${id}/extend`).set(bearer(ownerToken)).send({ reason: 'Large record to gather' });
    expect(res.status).toBe(200);
    expect(res.body.data.due_at).toBe(isoDay(new Date(new Date(`${before}T00:00:00Z`).getTime() + 30 * DAY)));
    expect(res.body.data.can_extend).toBe(false);
    const again = await request(app).post(`${API}/${id}/extend`).set(bearer(ownerToken)).send({ reason: 'Once more' });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'data_request_already_extended' });
  });

  it('refuses only with a reason, then stays closed', async () => {
    expect((await request(app).patch(`${API}/${id}`).set(bearer(ownerToken)).send({ status: 'in_progress' })).status).toBe(200);
    expect((await request(app).patch(`${API}/${id}`).set(bearer(ownerToken)).send({ status: 'refused' })).status).toBe(400);
    const refused = await request(app).patch(`${API}/${id}`).set(bearer(ownerToken)).send({ status: 'refused', decision_reason: 'Identity not confirmed' });
    expect(refused.status).toBe(200);
    expect(refused.body.data).toMatchObject({ status: 'refused', decision_reason: 'Identity not confirmed', days_left: null });
    expect((await request(app).patch(`${API}/${id}`).set(bearer(ownerToken)).send({ status: 'completed' })).status).toBe(409);
    expect((await request(app).post(`${API}/${id}/extend`).set(bearer(ownerToken)).send({ reason: 'Late' })).status).toBe(409);
    const events = (await request(app).get(`${API}/${id}`).set(bearer(ownerToken))).body.data.events.map((e: { action: string }) => e.action);
    expect(events).toEqual(['created', 'extended', 'status_changed', 'status_changed']);
  });

  it('filters by status, type and overdue', async () => {
    await prisma.dataSubjectRequest.create({ data: { organization_id: ctx.organizationId, requester_name: 'Old', type: 'correction', channel: 'other', received_at: new Date(Date.now() - 40 * DAY), due_at: new Date(Date.now() - 10 * DAY), created_by: ctx.userId } });
    const overdue = await request(app).get(`${API}?overdue=true`).set(bearer(ownerToken));
    expect(overdue.body.data.map((r: { requester_name: string }) => r.requester_name)).toEqual(['Old']);
    expect(overdue.body.data[0].overdue).toBe(true);
    const refused = await request(app).get(`${API}?status=refused`).set(bearer(ownerToken));
    expect(refused.body.data).toHaveLength(1);
    const corrections = await request(app).get(`${API}?type=correction`).set(bearer(ownerToken));
    expect(corrections.body.data).toHaveLength(1);
  });
});

describe('reminders', () => {
  it('reminds Owners and Admins 7 days before and flags overdue requests, once each', async () => {
    await prisma.dataSubjectRequest.deleteMany({ where: { organization_id: ctx.organizationId } });
    const now = new Date();
    const day = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + offset * DAY);
    await prisma.dataSubjectRequest.create({ data: { organization_id: ctx.organizationId, requester_name: 'Soon', type: 'access', channel: 'email', received_at: day(-23), due_at: day(7), created_by: ctx.userId } });
    await prisma.dataSubjectRequest.create({ data: { organization_id: ctx.organizationId, requester_name: 'Late', type: 'access', channel: 'email', received_at: day(-31), due_at: day(-1), created_by: ctx.userId } });
    expect(await dataRequestService.remind(now)).toMatchObject({ due: 1, overdue: 1 });
    expect(await dataRequestService.remind(now)).toMatchObject({ due: 0, overdue: 0 });
    expect(outbox.filter((m) => m.kind === 'lifecycle_data_request_due')).toHaveLength(2);
    expect(outbox.filter((m) => m.kind === 'lifecycle_data_request_overdue')).toHaveLength(2);
  });

  it('still reminds a request recorded late or after a missed run (due in less than 7 days), once', async () => {
    await prisma.dataSubjectRequest.deleteMany({ where: { organization_id: ctx.organizationId } });
    const now = new Date();
    const day = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + offset * DAY);
    await prisma.dataSubjectRequest.create({ data: { organization_id: ctx.organizationId, requester_name: 'Late entry', type: 'access', channel: 'email', received_at: day(-25), due_at: day(5), created_by: ctx.userId } });
    expect(await dataRequestService.remind(now)).toMatchObject({ due: 1 });
    expect(await dataRequestService.remind(now)).toMatchObject({ due: 0 });
  });

  it("keeps reminding the other requests when one clinic's notice fails (and that one is tried again next run)", async () => {
    await prisma.dataSubjectRequest.deleteMany({ where: { organization_id: ctx.organizationId } });
    const now = new Date();
    const day = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + offset * DAY);
    for (const name of ['First', 'Second']) {
      await prisma.dataSubjectRequest.create({ data: { organization_id: ctx.organizationId, requester_name: name, type: 'access', channel: 'email', received_at: day(-24), due_at: day(6), created_by: ctx.userId } });
    }
    const spy = jest.spyOn(notificationService, 'createForUsers').mockRejectedValueOnce(new Error('bell down'));
    try {
      expect(await dataRequestService.remind(now)).toMatchObject({ due: 1, errors: 1 });
    } finally {
      spy.mockRestore();
    }
    expect(await dataRequestService.remind(now)).toMatchObject({ due: 1, errors: 0 });
  });
});

describe("the clinic's own calendar day", () => {
  it("dates a request by the clinic's day, not the server's (00:30 in Riyadh is still yesterday in UTC)", async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { timezone: 'Asia/Riyadh' } });
    const now = new Date('2026-10-21T21:30:00.000Z'); // 00:30 on 22 October in Riyadh
    const actor = { id: ctx.userId, organization_id: ctx.organizationId };
    const row = await dataRequestService.create(actor, { requester_name: 'Night visitor', type: 'access', channel: 'phone', received_at: '2026-10-22' }, { ip_address: null, user_agent: null }, now);
    expect(row).toMatchObject({ received_at: '2026-10-22', due_at: '2026-11-21', days_left: 30, overdue: false });
  });

  it('filters overdue requests within the chosen status', async () => {
    const res = await request(app).get(`${API}?status=completed&overdue=true`).set(bearer(ownerToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });
});
