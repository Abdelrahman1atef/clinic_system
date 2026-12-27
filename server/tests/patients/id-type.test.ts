import request from 'supertest';
import { putFresh } from '../setup/fresh-put';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 037 (MVP v1.33 §7 rule 13; reception note N12, owner decision D3): identity as on the documents — an optional ID type beside
 * the ID number, both required when an insurance coverage is recorded; the coverage request may carry them and they are then
 * saved on the patient in the same step (audited as a patient update). Cash and discount files need no ID.
 */
describe('patients: ID type and the insurance coverage (§7 rule 13 v1.33)', () => {
  let ctx: CycleContext;
  let companyId: string;
  let seq = 0;

  const send = (method: 'post' | 'put', token: string, url: string, body: Record<string, unknown>) => request(app)[method](`/api/v1/${url}`).set(bearer(token)).send(body);

  const register = async (extra: Record<string, unknown> = {}) => {
    seq += 1;
    return send('post', ctx.receptionist.token, 'patients', {
      branch_id: ctx.branchId, gender: 'female', first_name: 'Identity', last_name: `Case${seq}`, first_name_ar: 'هوية', last_name_ar: `حالة${seq}`, phone: `+9665000086${String(seq).padStart(2, '0')}`, date_of_birth: '1990-01-01', ...extra,
    });
  };
  const insurance = (extra: Record<string, unknown> = {}) => ({ file_type: 'insurance', insurance_company_id: companyId, card_expiry: '2030-01-01', copay_pct: 20, ...extra });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'ID Insurance' } })).id;
  });
  afterAll(disconnectDb);

  it('registers and edits a patient with the ID number and its type; names stay as entered', async () => {
    const created = await register({ national_id: '2100000002', national_id_type: 'iqama' });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ national_id: '2100000002', national_id_type: 'iqama', first_name: 'Identity', first_name_ar: 'هوية' });
    const edited = await putFresh(app, `/api/v1/patients/${created.body.data.id}`, ctx.receptionist.token, { national_id_type: 'passport' });
    expect(edited.status).toBe(200);
    expect(edited.body.data.national_id_type).toBe('passport');
  });

  it('refuses an unknown ID type', async () => {
    const res = await register({ national_id: 'X1', national_id_type: 'driving_licence' });
    // The patient routes answer field errors with 400 (validation_error), as for every other patient field.
    expect(res.status).toBe(400);
  });

  it('refuses an insurance coverage for a patient without an ID: 422 coverage.id_required naming both fields', async () => {
    const patient = await register();
    const res = await send('put', ctx.receptionist.token, `patients/${patient.body.data.id}/coverage`, insurance());
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('coverage.id_required'));
    expect((res.body.error as { field: string }[]).map((f) => f.field).sort()).toEqual(['national_id', 'national_id_type']);
    expect(await prisma.patientCoverage.count({ where: { patient_id: patient.body.data.id } })).toBe(0);
  });

  it('saves the ID carried by the coverage request on the patient, with a patient update in the audit log', async () => {
    const patient = await register();
    const id = patient.body.data.id as string;
    const res = await send('put', ctx.receptionist.token, `patients/${id}/coverage`, insurance({ national_id: '1000000003', national_id_type: 'national_id' }));
    expect(res.status).toBe(200);
    expect(await prisma.patient.findUniqueOrThrow({ where: { id } })).toMatchObject({ national_id: '1000000003', national_id_type: 'national_id' });
    const entry = await waitForAudit({ entity_type: 'patient', entity_id: id, action: 'update' });
    expect((entry.changes as Record<string, { before: unknown; after: unknown }>).national_id_type).toEqual({ before: null, after: 'national_id' });
  });

  it('needs nothing more when the patient already has both, nor for a cash or discount file', async () => {
    const withId = await register({ national_id: '1000000004', national_id_type: 'national_id' });
    expect((await send('put', ctx.receptionist.token, `patients/${withId.body.data.id}/coverage`, insurance())).status).toBe(200);
    const plain = await register();
    expect((await send('put', ctx.receptionist.token, `patients/${plain.body.data.id}/coverage`, { file_type: 'discount', discount_pct: 10 })).status).toBe(200);
    expect((await send('put', ctx.receptionist.token, `patients/${plain.body.data.id}/coverage`, { file_type: 'cash' })).status).toBe(200);
  });
});
