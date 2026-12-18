import fs from 'fs';
import path from 'path';
import request from 'supertest';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg, msgWith } from '../setup/i18n';
import { seedDocumentsContext, uploadAs, jpeg, png, pdf, tiff, dicom, gif, exe, empty, big, type DocumentsContext } from './fixtures';

describe('POST /documents/upload (US1)', () => {
  let ctx: DocumentsContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDocumentsContext(app);
  });
  afterAll(disconnectDb);

  const storedFilePath = (documentId: string, ext: string, patientId = ctx.activePatientId) => {
    const year = new Date().getUTCFullYear();
    return path.join(env.UPLOAD_DIR, ctx.organizationId, patientId, String(year), `${documentId}${ext}`);
  };

  it.each([
    ['jpeg', jpeg(), 'x.jpg', 'image/jpeg', '.jpg'],
    ['png', png(), 'x.png', 'image/png', '.png'],
    ['pdf', pdf(), 'x.pdf', 'application/pdf', '.pdf'],
    ['tiff', tiff(), 'x.tif', 'image/tiff', '.tif'],
    ['dicom', dicom(), 'x.dcm', 'application/dicom', '.dcm'],
  ])('uploads a %s successfully', async (_label, buffer, name, mime, ext) => {
    const res = await uploadAs(
      app,
      ctx.doctorToken,
      { patient_id: ctx.activePatientId, category: 'other' },
      { buffer, name }
    );
    expect(res.status).toBe(201);
    expect(res.body.data.mime_type).toBe(mime);
    expect(res.body.data.file_name).toBe(name);
    expect(res.body.data.branch_id).toBe(ctx.branchId);
    expect(res.body.data.uploaded_by).toBe(ctx.doctorUserId);
    expect(res.body.data.archived_at).toBeNull();

    const stored = storedFilePath(res.body.data.id, ext);
    expect(fs.existsSync(stored)).toBe(true);
    expect(fs.readFileSync(stored).equals(buffer)).toBe(true);
  });

  it('accepts exactly MAX_FILE_SIZE bytes', async () => {
    const buf = big(env.MAX_FILE_SIZE);
    // craft a valid JPEG-signature buffer of exactly MAX_FILE_SIZE bytes
    buf[0] = 0xff;
    buf[1] = 0xd8;
    buf[2] = 0xff;
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: buf, name: 'max.jpg' });
    expect(res.status).toBe(201);
  });

  it('refuses MAX_FILE_SIZE + 1 with 413, leaving no row or file', async () => {
    const before = await countDocuments();
    const buf = big(env.MAX_FILE_SIZE + 1);
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: buf, name: 'toobig.jpg' });
    expect(res.status).toBe(413);
    expect(res.body.message).toBe(msgWith('errors.document_too_large', { max_mb: Math.round(env.MAX_FILE_SIZE / 1048576) }));
    expect(await countDocuments()).toBe(before);
  });

  it('refuses an empty file with 400 document_empty', async () => {
    const before = await countDocuments();
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: empty(), name: 'empty.jpg' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(msg('errors.document_empty'));
    expect(await countDocuments()).toBe(before);
  });

  it.each([
    ['gif', gif(), 'x.gif'],
    ['docx (zip signature)', Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), 'x.docx'],
    ['renamed executable', exe(), 'scan.jpg'],
  ])('refuses %s with 400 document_type_unsupported', async (_label, buffer, name) => {
    const before = await countDocuments();
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer, name });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(msg('errors.document_type_unsupported'));
    expect(await countDocuments()).toBe(before);
  });

  it('refuses no file part with 400 and field file', async () => {
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' });
    expect(res.status).toBe(400);
    expect(res.body.error.some((e: { field: string }) => e.field === 'file')).toBe(true);
  });

  it('refuses two file parts with 400 document_single_file', async () => {
    const res = await request(app)
      .post('/api/v1/documents/upload')
      .set(bearer(ctx.doctorToken))
      .field('patient_id', ctx.activePatientId)
      .field('category', 'other')
      .attach('file', jpeg(), 'a.jpg')
      .attach('file', jpeg(), 'b.jpg');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(msg('errors.document_single_file'));
  });

  it('accepts teeth on xray, sorted/unique, incl. deciduous 55', async () => {
    const res = await uploadAs(
      app,
      ctx.doctorToken,
      { patient_id: ctx.activePatientId, category: 'xray', tooth_numbers: [4, 2, 3, 2, 55] },
      { buffer: jpeg(), name: 'xray.jpg' }
    );
    expect(res.status).toBe(201);
    expect(res.body.data.tooth_numbers).toEqual([2, 3, 4, 55]);
  });

  it('accepts teeth as repeated fields on photo', async () => {
    const res = await request(app)
      .post('/api/v1/documents/upload')
      .set(bearer(ctx.doctorToken))
      .field('patient_id', ctx.activePatientId)
      .field('category', 'photo')
      .field('tooth_numbers', '3')
      .field('tooth_numbers', '2')
      .attach('file', jpeg(), 'photo.jpg');
    expect(res.status).toBe(201);
    expect(res.body.data.tooth_numbers).toEqual([2, 3]);
  });

  it.each([33, 0, 90])('refuses invalid tooth number %i', async (tooth) => {
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'xray', tooth_numbers: [tooth] }, { buffer: jpeg(), name: 'x.jpg' });
    expect(res.status).toBe(400);
    expect(res.body.error.some((e: { field: string }) => e.field === 'tooth_numbers')).toBe(true);
  });

  it('refuses teeth on lab_report with document_teeth_not_allowed', async () => {
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'lab_report', tooth_numbers: [3] }, { buffer: pdf(), name: 'lab.pdf' });
    expect(res.status).toBe(400);
    expect(res.body.error.some((e: { field: string; message: string }) => e.field === 'tooth_numbers' && e.message === msg('errors.document_teeth_not_allowed'))).toBe(true);
  });

  it('stores is_private=true from a provider doctor', async () => {
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other', is_private: true }, { buffer: pdf(), name: 'priv.pdf' });
    expect(res.status).toBe(201);
    expect(res.body.data.is_private).toBe(true);
  });

  it('stores is_private=true from the owner', async () => {
    const res = await uploadAs(app, ctx.ownerToken, { patient_id: ctx.activePatientId, category: 'other', is_private: true }, { buffer: pdf(), name: 'priv2.pdf' });
    expect(res.status).toBe(201);
    expect(res.body.data.is_private).toBe(true);
  });

  it('refuses is_private=true from the assistant with 403', async () => {
    const res = await uploadAs(app, ctx.assistantToken, { patient_id: ctx.activePatientId, category: 'other', is_private: true }, { buffer: pdf(), name: 'priv3.pdf' });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(msg('errors.document_private_forbidden'));
  });

  it('refuses is_private=true from the receptionist with 403', async () => {
    const res = await uploadAs(app, ctx.receptionistToken, { patient_id: ctx.activePatientId, category: 'other', is_private: true }, { buffer: pdf(), name: 'priv4.pdf' });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(msg('errors.document_private_forbidden'));
  });

  it('receptionist uploads successfully (upload-only) and gets the submitted details back', async () => {
    const res = await uploadAs(app, ctx.receptionistToken, { patient_id: ctx.activePatientId, category: 'consent_form', title: 'Consent' }, { buffer: pdf(), name: 'consent.pdf' });
    expect(res.status).toBe(201);
    expect(res.body.data.title).toBe('Consent');
    expect(res.body.data.category).toBe('consent_form');
  });

  it('refuses the accountant with 403 before the body is read', async () => {
    const res = await uploadAs(app, ctx.accountantToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'x.pdf' });
    expect(res.status).toBe(403);
  });

  it('allows uploads for inactive and deceased patients', async () => {
    const r1 = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.inactivePatientId, category: 'other' }, { buffer: pdf(), name: 'x.pdf' });
    expect(r1.status).toBe(201);
    const r2 = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.deceasedPatientId, category: 'other' }, { buffer: pdf(), name: 'x.pdf' });
    expect(r2.status).toBe(201);
  });

  it('refuses a patient of another organisation with 404', async () => {
    const { prisma } = require('../setup/db');
    const otherOrg = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other-org@test.clinic', phone: '+966500002000' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: otherOrg.id, name: 'Main', code: 'MAIN', is_main: true } });
    const otherPatient = await prisma.patient.create({
      data: { branch_id: otherBranch.id, patient_number: 'P-OTHER-ORG', first_name: 'Other', last_name: 'Org', phone: '+966500002001' },
    });
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: otherPatient.id, category: 'other' }, { buffer: pdf(), name: 'x.pdf' });
    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.patient_not_found'));
  });

  it('keeps only the last path segment of the file name (Windows and unix separators)', async () => {
    const r1 = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'C:\\scans\\x.pdf' });
    expect(r1.status).toBe(201);
    expect(r1.body.data.file_name).toBe('x.pdf');

    const r2 = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: '../x.pdf' });
    expect(r2.status).toBe(201);
    expect(r2.body.data.file_name).toBe('x.pdf');
  });

  it('keeps an Arabic file name', async () => {
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'أشعة.pdf' });
    expect(res.status).toBe(201);
    expect(res.body.data.file_name).toBe('أشعة.pdf');
  });

  it('rolls back the file when the repository create fails (FR-006)', async () => {
    const repo = require('../../src/modules/document/document.repository');
    const spy = jest.spyOn(repo, 'create').mockRejectedValueOnce(new Error('db down'));
    const before = await countDocuments();
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'fail.pdf' });
    expect(res.status).toBe(500);
    expect(await countDocuments()).toBe(before);
    spy.mockRestore();
  });

  it('refuses a title over 255 chars', async () => {
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other', title: 'x'.repeat(256) }, { buffer: pdf(), name: 'x.pdf' });
    expect(res.status).toBe(400);
    expect(res.body.error.some((e: { field: string }) => e.field === 'title')).toBe(true);
  });

  it('refuses a description over 5000 chars', async () => {
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other', description: 'x'.repeat(5001) }, { buffer: pdf(), name: 'x.pdf' });
    expect(res.status).toBe(400);
    expect(res.body.error.some((e: { field: string }) => e.field === 'description')).toBe(true);
  });
});

async function countDocuments(): Promise<number> {
  const { prisma } = require('../setup/db');
  return prisma.document.count();
}
