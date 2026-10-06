import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit, waitForAudit } from '../setup/audit';
import { bearer, createUserWithRoles, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * 021 US14 (clinical_exchange) T132 — FR-091, FR-092: the import flow (preview -> apply/discard).
 *   - `POST /patients/:id/clinical-imports` previews a FHIR R4 JSON file; an invalid file is 422
 *     `exchange.invalid_fhir`.
 *   - A patient-identity mismatch between the file and the target patient sets `patient_mismatch`; applying then
 *     needs `confirm_mismatch: true` (422 without it).
 *   - `POST /clinical-imports/:id/apply` creates only the accepted items, each stamped with `clinical_import_id`,
 *     through the existing dental/perio services (never a raw insert); unmappable items are listed with reasons
 *     and never applied; nothing changes for rejected/unmappable items; applying twice is 409.
 *   - `POST /clinical-imports/:id/discard` changes status without applying.
 *   - Both apply and discard are audited.
 *
 * The implementation (multer upload, parser/mapper, `clinical_imports` repository, apply/discard) does not exist
 * yet (T135) — this suite is written first and is expected to fail (404/500) until then.
 */
describe('clinical-exchange import (FR-091, FR-092)', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let patientId: string;
  let otherPatientId: string;

  const fhirBundle = (patientFamily = 'Patient', patientGiven = 'Target') => ({
    resourceType: 'Bundle',
    type: 'collection',
    entry: [
      {
        resource: {
          resourceType: 'Patient',
          name: [{ family: patientFamily, given: [patientGiven] }],
        },
      },
      {
        resource: {
          resourceType: 'Condition',
          id: 'imp-cond-1',
          code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'K02.9' }] },
          bodySite: {
            coding: [
              { system: 'http://terminology.hl7.org/CodeSystem/ADAUniversalToothDesignationSystem', code: '14' },
              { system: 'urn:iso:std:iso:3950', code: '24' },
            ],
          },
        },
      },
      {
        resource: {
          resourceType: 'Condition',
          id: 'imp-cond-unmappable',
          code: { coding: [{ system: 'http://unknown.example/codes', code: 'ZZZ-UNKNOWN' }] },
          bodySite: { coding: [{ system: 'urn:iso:std:iso:3950', code: '24' }] },
        },
      },
    ],
  });

  const uploadFile = (token: string, pid: string, body: object, filename = 'import.json') =>
    request(app)
      .post(`/api/v1/patients/${pid}/clinical-imports`)
      .set(bearer(token))
      .attach('file', Buffer.from(JSON.stringify(body)), filename);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-IMP-1', first_name: 'Target', last_name: 'Patient', phone: '+966500008001' },
    });
    const other = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-IMP-2', first_name: 'Someone', last_name: 'Else', phone: '+966500008002' },
    });
    patientId = patient.id;
    otherPatientId = other.id;
    await startAudit();
  });
  afterAll(disconnectDb);

  it('previews a valid FHIR file: 201 with a previewed import, listing mappable and unmappable items', async () => {
    const res = await uploadFile(ownerToken, patientId, fhirBundle('Patient', 'Target'));
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('previewed');
    expect(Array.isArray(res.body.data.items)).toBe(true);
    const mappable = res.body.data.items.filter((i: any) => i.mappable);
    const unmappable = res.body.data.items.filter((i: any) => !i.mappable);
    expect(mappable.length).toBeGreaterThan(0);
    expect(unmappable.length).toBeGreaterThan(0);
    expect(unmappable[0].reason).toBeTruthy();
  });

  it('rejects a non-FHIR file with 422 exchange.invalid_fhir', async () => {
    const res = await uploadFile(ownerToken, patientId, { not: 'a fhir bundle' });
    expect(res.status).toBe(422);
    expect(res.body.error?.code ?? res.body.message).toMatch(/exchange\.invalid_fhir/);
  });

  it('flags a patient-identity mismatch between the file and the target patient', async () => {
    const res = await uploadFile(ownerToken, otherPatientId, fhirBundle('Patient', 'Target'));
    expect(res.status).toBe(201);
    expect(res.body.data.patient_mismatch).toBe(true);
  });

  describe('apply', () => {
    let importId: string;
    let acceptedItemId: string;

    beforeAll(async () => {
      const preview = await uploadFile(ownerToken, patientId, fhirBundle('Patient', 'Target'), 'apply.json');
      importId = preview.body.data.id;
      acceptedItemId = preview.body.data.items.find((i: any) => i.mappable).id;
    });

    it('needs confirm_mismatch when the file does not match the target patient', async () => {
      const mismatchPreview = await uploadFile(ownerToken, patientId, fhirBundle('Nobody', 'Else'), 'mismatch.json');
      const mismatchId = mismatchPreview.body.data.id;
      const mismatchItemId = mismatchPreview.body.data.items.find((i: any) => i.mappable)?.id;
      const withoutConfirm = await request(app)
        .post(`/api/v1/clinical-imports/${mismatchId}/apply`)
        .set(bearer(ownerToken))
        .send({ item_ids: mismatchItemId ? [mismatchItemId] : [] });
      expect(withoutConfirm.status).toBe(422);
    });

    it('applies only the accepted items, stamping each created row with clinical_import_id, through the dental service rules', async () => {
      const res = await request(app)
        .post(`/api/v1/clinical-imports/${importId}/apply`)
        .set(bearer(ownerToken))
        .send({ item_ids: [acceptedItemId] });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('applied');
      const applied = res.body.data.items.find((i: any) => i.id === acceptedItemId);
      expect(applied.result_id).toBeTruthy();

      const created = await prisma.toothCondition.findFirst({ where: { clinical_import_id: importId } });
      expect(created).toBeTruthy();
    });

    it('never applies unmappable items and changes nothing for items the user did not accept', async () => {
      const importRow = await prisma.clinicalImport.findUniqueOrThrow({ where: { id: importId } });
      const items = importRow.items as any[];
      const unmappable = items.filter((i) => !i.mappable);
      expect(unmappable.every((i) => !i.result_id)).toBe(true);
    });

    it('applying the same import twice returns 409', async () => {
      const res = await request(app)
        .post(`/api/v1/clinical-imports/${importId}/apply`)
        .set(bearer(ownerToken))
        .send({ item_ids: [acceptedItemId] });
      expect(res.status).toBe(409);
    });

    it('audits the apply', async () => {
      const entry = await waitForAudit({ action: 'update', entity_type: 'clinical_import', entity_id: importId });
      expect(entry).toBeTruthy();
    });
  });

  describe('discard', () => {
    let importId: string;

    beforeAll(async () => {
      const preview = await uploadFile(ownerToken, patientId, fhirBundle('Patient', 'Target'), 'discard.json');
      importId = preview.body.data.id;
    });

    it('changes the status to discarded without applying anything', async () => {
      const before = await prisma.toothCondition.count();
      const res = await request(app).post(`/api/v1/clinical-imports/${importId}/discard`).set(bearer(ownerToken));
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('discarded');
      const after = await prisma.toothCondition.count();
      expect(after).toBe(before);
    });

    it('refuses to discard an already-resolved import (409)', async () => {
      const res = await request(app).post(`/api/v1/clinical-imports/${importId}/discard`).set(bearer(ownerToken));
      expect(res.status).toBe(409);
    });

    it('audits the discard', async () => {
      const entry = await waitForAudit({ action: 'update', entity_type: 'clinical_import', entity_id: importId });
      expect(entry).toBeTruthy();
    });
  });
});
