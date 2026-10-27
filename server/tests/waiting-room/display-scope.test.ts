import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { bustStatus } from '../../src/shared/tenant-status';

/**
 * 044 (MVP v1.42 §8 rule 26; audit 2026-10-25 TEN-01): the waiting-hall TV ran an ordinary staff session with Appointments
 * Read — anyone at a public screen could reach every patient's name, phone, date of birth and allergies. A hall screen is now
 * a display link made in Branch settings: its key opens the branch's calls of the day and nothing else, never refreshes, is
 * stored only as a hash, and stops working when removed, when the branch closes or when the clinic is cancelled.
 */
describe('waiting room: display links (TEN-01)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const displays = (token: string) => `/api/v1/branches/${ctx.branchId}/displays`;
  const asDisplay = (key: string) => ({ Authorization: `Display ${key}` });
  const calledPatient = async () => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-DSP-${seq}`, first_name: 'Hidden', last_name: `Person${seq}`, phone: `+9665000086${String(seq).padStart(2, '0')}` },
    });
    const apt = await createAppointment(ctx, { patientId: patient.id, status: 'scheduled' });
    expect((await request(app).post(`/api/v1/appointments/${apt.id}/check-in`).set(bearer(ctx.receptionist.token))).status).toBe(200);
    expect((await request(app).post(`/api/v1/appointments/${apt.id}/call`).set(bearer(ctx.receptionist.token))).status).toBe(200);
    return apt;
  };
  const newDisplay = async (name = 'Main hall') => {
    const res = await request(app).post(displays(ctx.ownerToken)).set(bearer(ctx.ownerToken)).send({ name });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; name: string; key: string; url: string };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: 0 } });
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { call_mode: 'display' } });
  });
  afterAll(disconnectDb);

  it('the Owner adds a hall screen and gets its link once — only a hash is stored, the list never shows the key', async () => {
    const display = await newDisplay();
    expect(display.key).toMatch(new RegExp(`^${ctx.organizationId}\\.${display.id}\\.[A-Za-z0-9_-]{40,}$`));
    expect(display.url).toMatch(/\/waiting-display#key=/);
    expect(display.url.endsWith(encodeURIComponent(display.key)) || display.url.endsWith(display.key)).toBe(true);
    const row = await prisma.waitingDisplay.findUniqueOrThrow({ where: { id: display.id } });
    expect(row.key_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(display.key.split('.')[2]);
    const list = await request(app).get(displays(ctx.ownerToken)).set(bearer(ctx.ownerToken));
    expect(list.status).toBe(200);
    expect(list.body.data[0]).toMatchObject({ id: display.id, name: 'Main hall', revoked_at: null });
    expect(JSON.stringify(list.body)).not.toContain(display.key.split('.')[2]);
  });

  it('a display key reads the branch\'s calls of today — ticket, doctor, room, nothing about the patient or the caller', async () => {
    const display = await newDisplay('Second hall');
    const apt = await calledPatient();
    const res = await request(app).get('/api/v1/appointments/calls').set(asDisplay(display.key));
    expect(res.status).toBe(200);
    expect(res.body.data.call_mode).toBe('display');
    expect(res.body.data.calls[0]).toMatchObject({ appointment_id: apt.id, ticket_number: expect.any(Number), provider: expect.any(Object) });
    expect(res.body.data.calls[0]).not.toHaveProperty('called_by_id');
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('Hidden');
    expect(text).not.toContain('P-DSP-');
    // The query cannot widen it: another day or branch is ignored, the key's own branch and today are used.
    const other = await request(app).get('/api/v1/appointments/calls?date=2099-01-01&branch_id=00000000-0000-4000-8000-000000000000').set(asDisplay(display.key));
    expect(other.status).toBe(200);
    expect(other.body.data.calls[0]).toMatchObject({ appointment_id: apt.id });
  });

  it('the same key opens nothing else — every other route answers 401', async () => {
    const display = await newDisplay('Lobby');
    for (const path of ['/api/v1/appointments', '/api/v1/appointments/today', '/api/v1/patients', `/api/v1/branches/${ctx.branchId}`, '/api/v1/auth/status']) {
      const res = await request(app).get(path).set(asDisplay(display.key));
      expect([path, res.status]).toEqual([path, 401]);
    }
    // Nor as a bearer token — it is not a session.
    expect((await request(app).get('/api/v1/appointments').set({ Authorization: `Bearer ${display.key}` })).status).toBe(401);
  });

  it('a removed screen, a wrong secret or another clinic\'s id stops at once (401)', async () => {
    const display = await newDisplay('Old TV');
    const [org, id, secret] = display.key.split('.');
    expect((await request(app).get('/api/v1/appointments/calls').set(asDisplay(`${org}.${id}.${secret}x`))).status).toBe(401);
    expect((await request(app).get('/api/v1/appointments/calls').set(asDisplay(`00000000-0000-4000-8000-000000000000.${id}.${secret}`))).status).toBe(401);
    expect((await request(app).get('/api/v1/appointments/calls').set(asDisplay('garbage'))).status).toBe(401);
    const removed = await request(app).delete(`${displays(ctx.ownerToken)}/${display.id}`).set(bearer(ctx.ownerToken));
    expect(removed.status).toBe(200);
    expect((await request(app).get('/api/v1/appointments/calls').set(asDisplay(display.key))).status).toBe(401);
  });

  it('a closed branch or a cancelled clinic stops every screen', async () => {
    const display = await newDisplay('Closing');
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { status: 'inactive' } });
    expect((await request(app).get('/api/v1/appointments/calls').set(asDisplay(display.key))).status).toBe(401);
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { status: 'active' } });
    // A lifecycle change busts the cached status (as platform-tenant moveStatus does).
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'cancelled' } });
    await bustStatus(ctx.organizationId);
    expect((await request(app).get('/api/v1/appointments/calls').set(asDisplay(display.key))).status).toBe(403);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'active' } });
    await bustStatus(ctx.organizationId);
    expect((await request(app).get('/api/v1/appointments/calls').set(asDisplay(display.key))).status).toBe(200);
  });

  it('only the Owner and Admins manage hall screens; staff boards keep reading the feed with their own session', async () => {
    expect((await request(app).post(displays(ctx.receptionist.token)).set(bearer(ctx.receptionist.token)).send({ name: 'X' })).status).toBe(403);
    expect((await request(app).get(displays(ctx.receptionist.token)).set(bearer(ctx.receptionist.token))).status).toBe(403);
    expect((await request(app).get('/api/v1/appointments/calls').set(bearer(ctx.receptionist.token))).status).toBe(200);
    expect((await request(app).post(displays(ctx.ownerToken)).set(bearer(ctx.ownerToken)).send({ name: '' })).status).toBe(400);
  });

  it('at most five live screens per branch', async () => {
    const live = await prisma.waitingDisplay.count({ where: { branch_id: ctx.branchId, revoked_at: null } });
    for (let i = live; i < 5; i += 1) await newDisplay(`Screen ${i}`);
    const sixth = await request(app).post(displays(ctx.ownerToken)).set(bearer(ctx.ownerToken)).send({ name: 'Too many' });
    expect(sixth.status).toBe(409);
  });
});
