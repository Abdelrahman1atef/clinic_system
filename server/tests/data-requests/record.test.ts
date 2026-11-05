import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, createUserWithRoles, bearer, type SeededContext } from '../setup/auth';
import { readTar } from '../setup/tar-reader';
import { startAudit, waitForAudit } from '../setup/audit';
import { recordPlan } from '../../src/shared/patient-record';
import { NOT_EXPORTED } from '../../src/shared/tenant-tables';

/**
 * Audit CLN-11 (PDPL access request): `GET /data-requests/:id/record` gives the whole record of the patient an access request names - found from the schema, one
 * patient only, no secret - and is audited as an export of the request. The plan is checked on its own too: a new clinical table must join it by itself.
 */
const API = '/api/v1/data-requests';
let ctx: SeededContext;
let ownerToken: string;
let doctorToken: string;
let patientId: string;
let otherId: string;
let requestId: string;

const download = (id: string, token = ownerToken) =>
  request(app)
    .get(`${API}/${id}/record`)
    .set(bearer(token))
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });

const entries = (body: Buffer) => Object.fromEntries(readTar(zlib.gunzipSync(body)).map((e) => [e.path, e.data]));
const rowsOf = (files: Record<string, Buffer>, table: string) => JSON.parse(files[`data/${table}.json`].toString('utf8')) as Record<string, unknown>[];

describe('the patient record plan', () => {
  it('reaches the patient, the visit, the findings, the money and the files from the schema alone, and nothing of the clinic', () => {
    const { models, links } = recordPlan();
    expect(models[0]).toBe('Patient');
    for (const model of ['Encounter', 'Diagnosis', 'Procedure', 'Appointment', 'Invoice', 'InvoiceItem', 'Payment', 'CreditNote', 'Document', 'Message', 'DentalChart', 'ToothRecord', 'ToothCondition']) {
      expect(models).toContain(model);
    }
    for (const model of ['Organization', 'Branch', 'User', 'AuditLog', 'Role', 'Service', ...NOT_EXPORTED]) expect(models).not.toContain(model);
    // every child comes after the model it points at, so a parent's ids are known before its children are read
    for (const link of links) expect(models.indexOf(link.parent)).toBeLessThan(models.indexOf(link.model));
  });

  // Pinned (planner review): the walk was checked by hand - every table in it holds only this patient's data - so a NEW table that joins the record shows up as a
  // deliberate diff of this file, to be read and accepted, never silently. Regenerate with `UPDATE_RECORD_PLAN=1`.
  it('is pinned: a new table joins the patient record as a deliberate change', () => {
    const file = path.resolve(__dirname, '../fixtures/patient-record-plan.json');
    const current = [...recordPlan().models].sort();
    if (process.env.UPDATE_RECORD_PLAN === '1') fs.writeFileSync(file, `${JSON.stringify(current, null, 2)}
`);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(current);
  });
});

describe('GET /data-requests/:id/record', () => {
  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    doctorToken = (await createUserWithRoles(app, ctx, ['doctor'])).token;
    const mk = (n: number, first: string) => prisma.patient.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, first_name: first, last_name: 'Record', patient_number: `P-REC-${n}`, phone: `+96650011${n}000` } });
    patientId = (await mk(1, 'Sara')).id;
    otherId = (await mk(2, 'Omar')).id;
    for (const [id, name] of [[patientId, 'Pulpitis of Sara'], [otherId, 'Gingivitis of Omar']] as const) {
      const encounter = await prisma.encounter.create({
        data: { branch_id: ctx.branchId, patient_id: id, provider_id: ctx.userId, created_by: ctx.userId, encounter_number: `ENC-${name.slice(0, 3)}`, encounter_date: new Date(), status: 'completed', chief_complaint: name },
      });
      await prisma.diagnosis.create({ data: { organization_id: ctx.organizationId, encounter_id: encounter.id, patient_id: id, name } });
    }
    const created = await request(app).post(API).set(bearer(ownerToken)).send({ patient_id: patientId, type: 'access', channel: 'in_person', received_at: new Date().toISOString().slice(0, 10) });
    expect(created.status).toBe(201);
    requestId = created.body.data.id;
  });
  afterAll(disconnectDb);

  it("downloads one patient's rows only, with a manifest, and never another patient's", async () => {
    const res = await download(requestId);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/gzip/);
    expect(res.headers['content-disposition']).toContain('patient-record-P-REC-1.tar.gz');
    const files = entries(res.body as Buffer);
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['README.txt', 'manifest.json', 'data/patients.json', 'data/diagnoses.json', 'data/encounters.json']));
    expect(rowsOf(files, 'patients').map((p) => p.id)).toEqual([patientId]);
    expect(rowsOf(files, 'diagnoses').map((d) => d.name)).toEqual(['Pulpitis of Sara']);
    expect(rowsOf(files, 'encounters')).toHaveLength(1);
    expect(files['data/patients.json'].toString('utf8')).not.toContain('Omar');
    const manifest = JSON.parse(files['manifest.json'].toString('utf8'));
    expect(manifest.tables).toMatchObject({ patients: 1, diagnoses: 1, encounters: 1 });
  });

  it('carries no secret column', async () => {
    const files = entries((await download(requestId)).body as Buffer);
    for (const body of Object.values(files)) expect(body.toString('utf8')).not.toMatch(/password_hash|totp_secret|token_sealed|private_key_box/);
  });

  it('is audited as an export of the request', async () => {
    // entries are written asynchronously by the audit worker (spec §17)
    const audit = await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'data_subject_request', entity_id: requestId, action: 'export' });
    expect(audit.description).toBe('data_request.record_export:P-REC-1');
  });

  it('is only for an access request that names a patient, and not for a refused one', async () => {
    const received_at = new Date().toISOString().slice(0, 10);
    const correction = await request(app).post(API).set(bearer(ownerToken)).send({ patient_id: patientId, type: 'correction', channel: 'in_person', received_at });
    expect((await download(correction.body.data.id)).status).toBe(409);
    const nobody = await request(app).post(API).set(bearer(ownerToken)).send({ type: 'access', channel: 'in_person', received_at, requester_name: 'Someone' });
    expect((await download(nobody.body.data.id)).status).toBe(409);
    const refused = await request(app).post(API).set(bearer(ownerToken)).send({ patient_id: patientId, type: 'access', channel: 'in_person', received_at });
    await request(app).patch(`${API}/${refused.body.data.id}`).set(bearer(ownerToken)).send({ status: 'refused', decision_reason: 'Identity not proven' });
    expect((await download(refused.body.data.id)).status).toBe(409);
    expect((await download('00000000-0000-4000-8000-0000000000aa')).status).toBe(404);
  });

  it('is refused to a doctor', async () => {
    expect((await download(requestId, doctorToken)).status).toBe(403);
  });
});
