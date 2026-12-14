import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';

/** 022 R12: the billing report kinds (`invoice`, `receipt`, `credit_note`, `statement`) and the read grant each needs. */
describe('billing: report events', () => {
  let ctx: SeededContext;
  let accountant: { token: string };
  let doctor: { token: string };
  let assistant: { token: string };
  let patientId: string;

  const send = (token: string, kind: string, subject_id?: string) =>
    request(app).post('/api/v1/report-events').set(bearer(token)).send({ kind, patient_id: patientId, subject_id, format: 'pdf' });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    accountant = await createUserWithRoles(app, ctx, ['accountant']);
    doctor = await createUserWithRoles(app, ctx, ['doctor']);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-RPTB-1', first_name: 'Bill', last_name: 'Patient', phone: '+966500002901' } })).id;
  });
  afterAll(disconnectDb);

  it.each(['invoice', 'receipt', 'credit_note', 'statement'])('records a print of kind %s for a caller with the grant', async (kind) => {
    const subject = '7a1d2c3b-0000-4000-8000-00000000000' + ['invoice', 'receipt', 'credit_note', 'statement'].indexOf(kind);
    const res = await send(accountant.token, kind, subject);
    expect(res.status).toBe(204);
    const row = await waitForAudit({ action: 'print', entity_type: 'report_event', entity_id: subject });
    expect(row.description).toContain(kind);
  });

  it('a doctor reads invoices and records receipt prints under their own Payments Read scope', async () => {
    expect((await send(doctor.token, 'invoice')).status).toBe(204);
    expect((await send(doctor.token, 'receipt')).status).toBe(204);
  });

  it.each(['invoice', 'receipt', 'credit_note', 'statement'])('an assistant (no billing grants) is refused kind %s', async (kind) => {
    expect((await send(assistant.token, kind)).status).toBe(403);
  });

  it('rejects an unknown kind (422/400)', async () => {
    expect([400, 422]).toContain((await send(accountant.token, 'bill')).status);
  });
});
