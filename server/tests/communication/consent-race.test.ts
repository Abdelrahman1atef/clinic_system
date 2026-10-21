import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import * as consentRepository from '../../src/modules/consent/consent.repository';

/**
 * Audit 2026-10-19 (P3; MVP v1.19 §14 rules 19–20): a staff change of one preference wrote every flag back as it was
 * read — a patient's STOP reply landing between that read and the write was undone and promotions resumed. Only the
 * flags a change names are written now.
 */
describe('a consent change racing a STOP reply (audit P3)', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-STOP-1', first_name: 'Lina', last_name: 'Hassan', phone: '+966500003333' } })).id;
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(disconnectDb);

  it('keeps marketing off when the STOP lands between the read and the write of another change', async () => {
    expect((await request(app).put(`/api/v1/patients/${patientId}/consent`).set(bearer(token)).send({ marketing_opt_in: true })).status).toBe(200);
    const real = consentRepository.findByPatient;
    jest.spyOn(consentRepository, 'findByPatient').mockImplementationOnce((async (id: string) => {
      const row = await real(id);
      await prisma.marketingConsent.update({ where: { patient_id: patientId }, data: { marketing_opt_in: false, marketing_method: 'patient_reply' } }); // the STOP
      return row;
    }) as never);
    const res = await request(app).put(`/api/v1/patients/${patientId}/consent`).set(bearer(token)).send({ sms_opt_in: false });
    expect(res.status).toBe(200);
    expect(await prisma.marketingConsent.findUniqueOrThrow({ where: { patient_id: patientId } })).toMatchObject({ marketing_opt_in: false, sms_opt_in: false });
  });
});
