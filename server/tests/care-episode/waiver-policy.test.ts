jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

describe('strict visit waiver approvals', () => {
  let ctx: CycleContext;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    for (const [resource, action] of [['invoices', 'update'], ['care_episodes', 'financial_request']]) {
      const permission = await prisma.permission.findFirstOrThrow({ where: { resource, action } });
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'all' },
      });
    }
  }, 60_000);
  afterAll(disconnectDb);

  it('queues an exact waiver and records it only after independent approval', async () => {
    const patient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: 'P-STRICT-WAIVER', first_name: 'Strict', last_name: 'Waiver', phone: '+966500008855',
    } });
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient.id, chief_complaint: 'Courtesy waiver' });
    const completed = await request(app).post(`/api/v1/encounters/${visit.id}/complete`).set(bearer(ctx.doctor.token)).send({});
    expect(completed.status).toBe(200);
    expect(await prisma.invoice.count({ where: { encounter_id: visit.id, status: { not: 'cancelled' } } })).toBe(0);

    const submitted = await request(app).post(`/api/v1/encounters/${visit.id}/no-charge`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-waiver-request-0001').send({ note: 'Clinic approved a courtesy visit after review' });
    expect(submitted.status).toBe(201);
    const id = submitted.body.data.id as string;
    expect(submitted.body.data).toMatchObject({ request_type: 'waiver', encounter_id: visit.id, status: 'pending' });
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).no_charge_reason).not.toBe('waived');

    const decideGrant = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'financial_decide' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: decideGrant.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: decideGrant.id, scope: 'all' },
    });
    expect((await request(app).post(`/api/v1/invoice-waiver-requests/${id}/approve`).set(bearer(ctx.doctor.token)).send({})).status).toBe(403);
    expect((await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id } })).status).toBe('pending');

    const approved = await request(app).post(`/api/v1/invoice-waiver-requests/${id}/approve`).set(bearer(ctx.accountant.token)).send({ reason: 'Courtesy authorized' });
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('executed');
    const stored = await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } });
    expect(stored).toMatchObject({ no_charge_reason: 'waived', no_charge_note: 'Clinic approved a courtesy visit after review', no_charge_by: ctx.accountant.id });
  });

  it('replays an idempotent request and supports requester withdrawal and independent rejection', async () => {
    const firstPatient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: 'P-WAIVER-WITHDRAW', first_name: 'Pending', last_name: 'Waiver', phone: '+966500008856',
    } });
    const firstVisit = await startVisit(app, ctx.doctor.token, { patient_id: firstPatient.id, chief_complaint: 'Withdraw waiver' });
    await request(app).post(`/api/v1/encounters/${firstVisit.id}/complete`).set(bearer(ctx.doctor.token)).send({}).expect(200);
    const firstRequest = await request(app).post(`/api/v1/encounters/${firstVisit.id}/no-charge`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-waiver-withdraw-0001').send({ note: 'Courtesy visit subject to review' }).expect(201);
    const replay = await request(app).post(`/api/v1/encounters/${firstVisit.id}/no-charge`).set(bearer(ctx.doctor.token))
      .set('Idempotency-Key', 'strict-waiver-withdraw-0001').send({ note: 'Courtesy visit subject to review' }).expect(201);
    expect(replay.body.data.id).toBe(firstRequest.body.data.id);
    const withdrawn = await request(app).post(`/api/v1/invoice-waiver-requests/${firstRequest.body.data.id}/withdraw`)
      .set(bearer(ctx.doctor.token)).send({}).expect(200);
    expect(withdrawn.body.data.status).toBe('withdrawn');

    const secondPatient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: 'P-WAIVER-DECLINE', first_name: 'Declined', last_name: 'Waiver', phone: '+966500008857',
    } });
    const secondVisit = await startVisit(app, ctx.doctor.token, { patient_id: secondPatient.id, chief_complaint: 'Decline waiver' });
    await request(app).post(`/api/v1/encounters/${secondVisit.id}/complete`).set(bearer(ctx.doctor.token)).send({}).expect(200);
    const secondRequest = await request(app).post(`/api/v1/encounters/${secondVisit.id}/no-charge`).set(bearer(ctx.doctor.token))
      .send({ note: 'Courtesy visit subject to finance review' }).expect(201);
    const declined = await request(app).post(`/api/v1/invoice-waiver-requests/${secondRequest.body.data.id}/decline`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Clinic policy does not allow this waiver' }).expect(200);
    expect(declined.body.data.status).toBe('rejected');
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: secondVisit.id } })).no_charge_reason).not.toBe('waived');

    const expiredPatient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId, patient_number: 'P-WAIVER-EXPIRED', first_name: 'Expired', last_name: 'Waiver', phone: '+966500008858',
    } });
    const expiredVisit = await startVisit(app, ctx.doctor.token, { patient_id: expiredPatient.id, chief_complaint: 'Expired waiver' });
    await request(app).post(`/api/v1/encounters/${expiredVisit.id}/complete`).set(bearer(ctx.doctor.token)).send({}).expect(200);
    const realNow = Date.now;
    let expiredId: string;
    try {
      jest.spyOn(Date, 'now').mockReturnValue(realNow() - 26 * 60 * 60 * 1000);
      const expiredSubmit = await request(app).post(`/api/v1/encounters/${expiredVisit.id}/no-charge`).set(bearer(ctx.doctor.token))
        .set('Idempotency-Key', 'strict-waiver-expired-0001').send({ note: 'This request expires before review' });
      expect(expiredSubmit.status).toBe(201);
      expiredId = expiredSubmit.body.data.id as string;
    } finally {
      jest.restoreAllMocks();
    }
    const expiredApproval = await request(app).post(`/api/v1/invoice-waiver-requests/${expiredId!}/approve`)
      .set(bearer(ctx.accountant.token)).send({ reason: 'Too late to approve' });
    expect(expiredApproval.status).toBe(409);
    expect(await prisma.careFinancialRequest.findUniqueOrThrow({ where: { id: expiredId! } })).toMatchObject({ status: 'expired', request_type: 'waiver' });
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: expiredVisit.id } })).no_charge_reason).not.toBe('waived');
  });
});
