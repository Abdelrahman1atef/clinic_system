import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, createUserWithRoles, provisionRoles, sameSite, sessionCookieOf } from '../setup/auth';
import { addMembership } from '../setup/identity';
import { seedCycleContext } from '../cycle/fixtures';

/** 065: the Owner grants access, but conversation reads still require active membership within the clinic. */
describe('staff chat', () => {
  afterAll(disconnectDb);

  it('keeps cross-branch chats private, counts unread messages, handles retries, and applies revocation', async () => {
    await resetDb();
    const ctx = await seedCycleContext(app);
    const north = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Chat North', code: 'NCHAT' } });
    await prisma.user.update({ where: { id: ctx.otherDoctor.id }, data: { branch_id: north.id } });
    const url = '/api/v1/staff-chat';
    expect((await request(app).get(`${url}/contacts`).set(bearer(ctx.doctor.token))).status).toBe(403);
    expect((await request(app).put(`${url}/settings`).set(bearer(ctx.receptionist.token)).send({ enabled: true })).status).toBe(403);
    expect((await request(app).put(`${url}/settings`).set(bearer(ctx.ownerToken)).send({ enabled: true })).status).toBe(200);
    const grant = (id: string, enabled: boolean) => request(app).put(`${url}/members/${id}`).set(bearer(ctx.ownerToken)).send({ enabled });
    for (const member of [ctx.doctor.id, ctx.otherDoctor.id, ctx.userId]) expect((await grant(member, true)).status).toBe(200);

    const [conversation, reverse] = await Promise.all([
      request(app).post(`${url}/conversations`).set(bearer(ctx.doctor.token)).send({ member_id: ctx.otherDoctor.id }),
      request(app).post(`${url}/conversations`).set(bearer(ctx.otherDoctor.token)).send({ member_id: ctx.doctor.id.toUpperCase() }),
    ]);
    expect(conversation.status).toBe(201);
    expect(reverse.body.data.id).toBe(conversation.body.data.id);
    const path = `${url}/conversations/${conversation.body.data.id}`;
    const text = 'Private clinic discussion';
    const message = { client_id: '32aa3b8b-19fd-4591-95bf-0c91c3d1e207', body: text };
    const send = () => request(app).post(`${path}/messages`).set(bearer(ctx.doctor.token)).send(message);
    const [sent, retried] = await Promise.all([send(), send()]);
    expect(sent.status).toBe(201);
    expect(retried.status).toBe(201);
    expect(retried.body.data.id).toBe(sent.body.data.id);
    expect((await request(app).post(`${path}/messages`).set(bearer(ctx.doctor.token)).send({ ...message, body: 'Different text' })).status).toBe(409);
    expect((await request(app).get(`${path}/messages`).set(bearer(ctx.ownerToken))).status).toBe(404);
    const received = await request(app).get(`${path}/messages`).set(bearer(ctx.otherDoctor.token));
    expect(received.status).toBe(200);
    expect(received.body.data.items).toEqual([expect.objectContaining({ id: sent.body.data.id, body: text })]);
    const list = () => request(app).get(`${url}/conversations`).set(bearer(ctx.otherDoctor.token));
    expect((await list()).body.data.items).toEqual([expect.objectContaining({ unread: 1 })]);
    expect((await request(app).put(`${path}/read`).set(bearer(ctx.otherDoctor.token)).send({ message_id: sent.body.data.id })).status).toBe(200);
    expect((await list()).body.data.items).toEqual([expect.objectContaining({ unread: 0 })]);
    const notice = await prisma.notification.findFirstOrThrow({ where: { user_id: ctx.otherDoctor.id, title_key: 'notification.staff_chat.title' } });
    expect(JSON.stringify(notice)).not.toContain(text);
    expect(await prisma.notification.count({ where: { user_id: ctx.otherDoctor.id, title_key: 'notification.staff_chat.title' } })).toBe(1);

    const otherClinic = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other clinic', staff_chat_enabled: true } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: otherClinic.id, name: 'Other main', code: 'OTH', is_main: true } });
    const roles = await provisionRoles(otherClinic.id);
    const outsider = await createUserWithRoles(app, {
      organizationId: otherClinic.id, branchId: otherBranch.id, roles, roleId: roles.owner, userId: ctx.userId,
    }, ['doctor']);
    await prisma.user.update({ where: { id: outsider.userId }, data: { staff_chat_enabled: true } });
    expect((await request(app).get(`${path}/messages`).set(bearer(outsider.token))).status).toBe(404);
    expect((await request(app).post(`${url}/conversations`).set(bearer(outsider.token)).send({ member_id: ctx.doctor.id })).status).toBe(404);

    const doctor = await prisma.user.findUniqueOrThrow({ where: { id: ctx.doctor.id }, select: { email: true, identity_id: true } });
    const signedIn = await request(app).post('/api/v1/auth/login').set(sameSite()).send({ email: doctor.email, password: ADMIN_PASSWORD });
    expect(signedIn.status).toBe(200);
    const otherMembership = await addMembership(doctor.identity_id, {
      organizationId: otherClinic.id, branchId: otherBranch.id, roles,
    }, ['doctor']);
    await prisma.user.update({ where: { id: otherMembership.id }, data: { staff_chat_enabled: true } });
    const switched = await request(app).post('/api/v1/auth/switch')
      .set(bearer(signedIn.body.data.token)).set(sameSite()).set('Cookie', sessionCookieOf(signedIn)).send({ user_id: otherMembership.id });
    expect(switched.status).toBe(200);
    const switchedToken = switched.body.data.token as string;
    expect((await request(app).get(`${url}/conversations`).set(bearer(switchedToken))).body.data.items).toEqual([]);
    expect((await request(app).get(`${path}/messages`).set(bearer(switchedToken))).status).toBe(404);

    expect((await grant(ctx.otherDoctor.id, false)).status).toBe(200);
    expect((await request(app).get(`${path}/messages`).set(bearer(ctx.otherDoctor.token))).status).toBe(403);
    expect((await request(app).put(`${url}/settings`).set(bearer(ctx.ownerToken)).send({ enabled: false })).status).toBe(200);
    expect((await request(app).get(`${url}/conversations`).set(bearer(ctx.ownerToken))).status).toBe(403);
    expect(await prisma.staffMessage.count({ where: { organization_id: ctx.organizationId } })).toBe(1);
  });
});
