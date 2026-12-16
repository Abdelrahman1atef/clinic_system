jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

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
  let otherBranchPatientId: string;
  let branchLimitedImporterToken: string;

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
    const otherBranch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Import Other', name_ar: 'فرع آخر', code: 'IMP-OTHER' } });
    const otherBranchPatient = await prisma.patient.create({
      data: { branch_id: otherBranch.id, patient_number: 'P-IMP-3', first_name: 'Other', last_name: 'Branch', phone: '+966500008003' },
    });
    const importPermission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'clinical_data', action: 'import' } } });
    await prisma.rolePermission.create({ data: { role_id: ctx.roles.receptionist, permission_id: importPermission.id, scope: 'all' } });
    const branchLimitedImporter = await createUserWithRoles(app, ctx, ['receptionist'], 'branch-importer@test.clinic');
    patientId = patient.id;
    otherPatientId = other.id;
    otherBranchPatientId = otherBranchPatient.id;
    branchLimitedImporterToken = branchLimitedImporter.token;
    await startAudit();
  });
  afterAll(disconnectDb);

  it('previews a valid FHIR file: 201 with a previewed import, listing mappable and unmappable items', async () => {
    const res = await uploadFile(ownerToken, patientId, fhirBundle('Patient', 'Target'));
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('previewed');
    const persisted = await prisma.clinicalImport.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(persisted.branch_id).toBe(ctx.branchId);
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

  it('keeps clinical import preview and actions inside the caller branch access', async () => {
    const previewOutsideBranch = await uploadFile(branchLimitedImporterToken, otherBranchPatientId, fhirBundle('Patient', 'Branch'));
    expect(previewOutsideBranch.status).toBe(404);

    const ownerPreview = await uploadFile(ownerToken, otherBranchPatientId, fhirBundle('Patient', 'Branch'), 'other-branch.json');
    expect(ownerPreview.status).toBe(201);
    const importId = ownerPreview.body.data.id;
    expect((await request(app).post(`/api/v1/clinical-imports/${importId}/apply`).set(bearer(branchLimitedImporterToken)).send({ item_ids: [] })).status).toBe(404);
    expect((await request(app).post(`/api/v1/clinical-imports/${importId}/discard`).set(bearer(branchLimitedImporterToken))).status).toBe(404);
    expect(await prisma.clinicalImport.findUniqueOrThrow({ where: { id: importId } })).toMatchObject({ branch_id: (await prisma.patient.findUniqueOrThrow({ where: { id: otherBranchPatientId } })).branch_id, status: 'previewed' });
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

    it('applies only accepted items as an authorized shared-patient import and keeps rows unlinked from visits', async () => {
      const res = await request(app)
        .post(`/api/v1/clinical-imports/${importId}/apply`)
        .set(bearer(ownerToken))
        .send({ item_ids: [acceptedItemId] });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('applied');
      const applied = res.body.data.items.find((i: any) => i.id === acceptedItemId);
      expect(applied.result_id).toBeTruthy();

      const created = await prisma.toothCondition.findFirst({ where: { clinical_import_id: importId } });
      expect(created).toMatchObject({ clinical_import_id: importId, encounter_id: null });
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

    it('serializes concurrent apply requests and creates each imported condition once', async () => {
      const preview = await uploadFile(ownerToken, patientId, fhirBundle('Patient', 'Target'), 'concurrent-apply.json');
      const concurrentImportId = preview.body.data.id;
      const concurrentItemId = preview.body.data.items.find((i: any) => i.mappable).id;
      const apply = () => request(app)
        .post(`/api/v1/clinical-imports/${concurrentImportId}/apply`)
        .set(bearer(ownerToken))
        .send({ item_ids: [concurrentItemId] });

      const results = await Promise.all([apply(), apply()]);
      expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
      expect(await prisma.clinicalImport.findUniqueOrThrow({ where: { id: concurrentImportId } })).toMatchObject({ status: 'applied' });
      expect(await prisma.toothCondition.count({ where: { clinical_import_id: concurrentImportId } })).toBe(1);
    });

    it('rolls back staged dental rows and status when applying a corrupt item fails', async () => {
      const preview = await uploadFile(ownerToken, patientId, fhirBundle('Patient', 'Target'), 'rollback-apply.json');
      const rollbackImportId = preview.body.data.id;
      const importRow = await prisma.clinicalImport.findUniqueOrThrow({ where: { id: rollbackImportId } });
      const items = importRow.items as any[];
      const accepted = items.find((item) => item.mappable);
      accepted.toothNumber = 'invalid-tooth-number';
      await prisma.clinicalImport.update({ where: { id: rollbackImportId }, data: { items } });

      const result = await request(app)
        .post(`/api/v1/clinical-imports/${rollbackImportId}/apply`)
        .set(bearer(ownerToken))
        .send({ item_ids: [accepted.id] });

      // #62: the 500 is the contract for a corrupt *stored* item, not a path a file can take. `mapConditionResource` puts
      // `toothNumber` on an item only when it marks that item mappable, and the number comes from the tooth catalogue, so an
      // uploaded bundle cannot produce this row - writing it straight to the database is the only route, which is what this
      // test does. Pinned to exactly 500 rather than "any 5xx", so a 502 or a 503 cannot stand in for the refusal; the
      // rollback assertions below are what prove the refusal happened rather than that the process crashed.
      expect(result.status).toBe(500);
      expect(await prisma.clinicalImport.findUniqueOrThrow({ where: { id: rollbackImportId } })).toMatchObject({ status: 'previewed' });
      expect(await prisma.toothCondition.count({ where: { clinical_import_id: rollbackImportId } })).toBe(0);
    });

    it('lists a condition with an unrecognised tooth coding as unmappable, so no tooth number reaches the write (#62)', async () => {
      const bundle = {
        resourceType: 'Bundle',
        type: 'collection',
        entry: [
          { resource: { resourceType: 'Patient', name: [{ family: 'Patient', given: ['Target'] }] } },
          {
            resource: {
              resourceType: 'Condition',
              id: 'imp-cond-bad-tooth',
              code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'K02.9' }] },
              bodySite: { coding: [{ system: 'urn:iso:std:iso:3950', code: '99' }] },
            },
          },
        ],
      };
      const preview = await uploadFile(ownerToken, patientId, bundle, 'bad-tooth.json');
      expect(preview.status).toBe(201);
      const item = preview.body.data.items.find((i: any) => i.id === 'imp-cond-bad-tooth');
      expect(item).toMatchObject({ mappable: false, reason: 'Unrecognised tooth coding' });
      expect(item.toothNumber).toBeUndefined();

      const apply = await request(app)
        .post(`/api/v1/clinical-imports/${preview.body.data.id}/apply`)
        .set(bearer(ownerToken))
        .send({ item_ids: [item.id] });
      expect(apply.status).toBe(200);
      expect(await prisma.toothCondition.count({ where: { clinical_import_id: preview.body.data.id } })).toBe(0);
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

    it('serializes apply against discard so only one terminal transition wins', async () => {
      const preview = await uploadFile(ownerToken, patientId, fhirBundle('Patient', 'Target'), 'apply-discard-race.json');
      const racedImportId = preview.body.data.id;
      const itemId = preview.body.data.items.find((i: any) => i.mappable).id;
      const [apply, discard] = await Promise.all([
        request(app).post(`/api/v1/clinical-imports/${racedImportId}/apply`).set(bearer(ownerToken)).send({ item_ids: [itemId] }),
        request(app).post(`/api/v1/clinical-imports/${racedImportId}/discard`).set(bearer(ownerToken)),
      ]);
      expect([apply.status, discard.status].sort()).toEqual([200, 409]);
      const finalImport = await prisma.clinicalImport.findUniqueOrThrow({ where: { id: racedImportId } });
      const importedConditions = await prisma.toothCondition.count({ where: { clinical_import_id: racedImportId } });
      if (finalImport.status === 'applied') expect(importedConditions).toBe(1);
      else {
        expect(finalImport.status).toBe('discarded');
        expect(importedConditions).toBe(0);
      }
    });

    it('audits the discard', async () => {
      const entry = await waitForAudit({ action: 'update', entity_type: 'clinical_import', entity_id: importId });
      expect(entry).toBeTruthy();
    });
  });
});
