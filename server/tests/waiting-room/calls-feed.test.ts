import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 041 (MVP v1.40 §8 rule 26; spec FR-013–FR-017, contracts/endpoints.md): the calls feed behind the chime and the waiting-hall
 * screen — newest first, the branch-day only, the branch's call mode, and never a patient detail; the Owner's call mode setting.
 */
describe('waiting room: calls feed and call mode (rule 26)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const feed = (token: string, query = '') => request(app).get(`/api/v1/appointments/calls${query}`).set(bearer(token));
  const calledPatient = async (providerId?: string) => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-FEED-${seq}`, first_name: 'Secret', last_name: `Name${seq}`, phone: `+9665000087${String(seq).padStart(2, '0')}` },
    });
    const apt = await createAppointment(ctx, { patientId: patient.id, status: 'scheduled', providerId });
    expect((await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`)).status).toBe(200);
    expect((await post(ctx.receptionist.token, `appointments/${apt.id}/call`)).status).toBe(200);
    return apt;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: 0 } });
  });
  afterAll(disconnectDb);

  it('lists the branch-day\'s calls newest first with ticket, doctor and room, the call mode, and no patient detail at all', async () => {
    const a = await calledPatient();
    const b = await calledPatient(ctx.otherDoctor.id);
    const res = await feed(ctx.receptionist.token);
    expect(res.status).toBe(200);
    expect(res.body.data.call_mode).toBe('table');
    const calls = res.body.data.calls as Record<string, any>[];
    expect(calls.map((c) => c.appointment_id).slice(0, 2)).toEqual([b.id, a.id]);
    expect(calls[0]).toMatchObject({ ticket_number: expect.any(Number), call_count: 1, provider: { id: ctx.otherDoctor.id } });
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/patient/i);
    expect(text).not.toContain('Secret');
    expect(text).not.toContain('P-FEED-');
    expect(text).not.toContain('+96650000');
  });

  it('a doctor with own scope sees only their own calls; at most 20 are listed', async () => {
    const own = await feed(ctx.doctor.token);
    expect((own.body.data.calls as { provider: { id: string } }[]).every((c) => c.provider.id === ctx.doctor.id)).toBe(true);
    for (let i = 0; i < 20; i += 1) await calledPatient();
    expect((await feed(ctx.receptionist.token)).body.data.calls).toHaveLength(20);
  });

  it('another day lists nothing; another organisation\'s branch is not found', async () => {
    expect((await feed(ctx.receptionist.token, '?date=2099-01-01')).body.data.calls).toEqual([]);
    const otherOrg = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other', slug: `other-feed-${Date.now()}` } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: otherOrg.id, name: 'X', code: 'X', country: 'SA' } });
    expect((await feed(ctx.receptionist.token, `?branch_id=${otherBranch.id}`)).status).toBe(404);
  });

  it('the Owner and Admins set the branch\'s call mode; a wrong value is refused; the desk may not change it', async () => {
    const put = (token: string, call_mode: unknown) => request(app).put(`/api/v1/branches/${ctx.branchId}`).set(bearer(token)).send({ call_mode });
    const set = await put(ctx.ownerToken, 'display');
    expect(set.status).toBe(200);
    expect(set.body.data.call_mode).toBe('display');
    expect((await feed(ctx.receptionist.token)).body.data.call_mode).toBe('display');
    expect((await put(ctx.ownerToken, 'loud')).status).toBe(400);
    expect((await put(ctx.receptionist.token, 'table')).status).toBe(403);
    expect((await prisma.branch.findUniqueOrThrow({ where: { id: ctx.branchId } })).call_mode).toBe('display');
  });
});
