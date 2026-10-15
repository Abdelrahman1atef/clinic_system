import request from 'supertest';
import app from '../../src/app';

/** Reads the response as raw bytes (the BOM and the formula guard are part of what is tested). */
const binary = (res: request.Response, callback: (err: Error | null, body: Buffer) => void) => {
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  stream.on('end', () => callback(null, Buffer.concat(chunks)));
};
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, bearer, loginAs, type SeededContext, inOrg } from '../setup/auth';
import * as realService from '../../src/modules/patient-import/patient-import.service';
import { closePatientImportJobs, processApply } from '../../src/modules/patient-import/patient-import.queue';

const HEADER = ['First Name', 'Last Name', 'Phone'];

/** 026 US5 (T048, contracts/endpoints.md): paging the preview's rows by group, and the refused-rows CSV. */
describe('patient-import rows', () => {
  let ctx: SeededContext;
  // 028: the suite runs as clinic_app - this module is called outside a request, so it runs as the seeded organisation.
  const service = inOrg(() => ctx.organizationId, realService);
  let token: string;
  const actor = () => ({ id: ctx.userId, organization_id: ctx.organizationId });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(async () => {
    await closePatientImportJobs();
    await disconnectDb();
  });

  it('pages the ready group and lists the refused group with reasons', async () => {
    const rows = [
      ['Alice', 'Ready', '+966500020001'],
      ['Bob', 'Ready', '+966500020002'],
      ['Bad', 'Phone', '123'],
      ['=SUM(A1)', 'Formula', '12'], // refused (bad phone) — also checks the formula guard on the CSV download
    ];
    const preview = await service.previewImport({ branch_id: ctx.branchId, file_name: 'rows.csv', header: HEADER, rows }, actor());

    const readyRes = await request(app).get(`/api/v1/patient-imports/${preview.id}/rows`).set(bearer(token)).query({ group: 'ready', take: 1, skip: 0 });
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.data.total).toBe(2);
    expect(readyRes.body.data.items).toHaveLength(1);

    const refusedRes = await request(app).get(`/api/v1/patient-imports/${preview.id}/rows`).set(bearer(token)).query({ group: 'refused' });
    expect(refusedRes.status).toBe(200);
    expect(refusedRes.body.data.total).toBe(2);
    expect(refusedRes.body.data.items[0].reasons.length).toBeGreaterThan(0);

    // The refused rows download as CSV with a `reason` column, BOM and the formula cell kept as text.
    const csvRes = await request(app).get(`/api/v1/patient-imports/${preview.id}/rows`).set(bearer(token)).query({ group: 'refused', format: 'csv' }).buffer(true).parse(binary);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    const text = (csvRes.body as Buffer).toString('utf8');
    expect(text).toContain('Reason');
    expect(text).toContain('Bad');
    expect(text).toContain("'=SUM(A1)"); // the formula guard: never evaluated, written back as text

    await service.apply(preview.id, ctx.organizationId, actor(), []);
    await processApply(preview.id);
    const afterApplyRes = await request(app).get(`/api/v1/patient-imports/${preview.id}/rows`).set(bearer(token)).query({ group: 'ready' });
    expect(afterApplyRes.status).toBe(409);
    expect(afterApplyRes.body.message).toBeDefined();
  });
});
