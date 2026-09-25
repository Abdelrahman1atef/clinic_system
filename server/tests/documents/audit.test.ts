import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { startAudit, waitForAudit, expectNoAudit } from '../setup/audit';
import { bearer } from '../setup/auth';
import { seedDocumentsContext, uploadAs, pdf, jpeg, DocumentsContext } from './fixtures';

/** 012-documents T065 (FR-022, SC-007): every document write and sensitive read is audited. */
describe('document module audit trail', () => {
  let ctx: DocumentsContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDocumentsContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  it('records upload as a create with no diff', async () => {
    const res = await uploadAs(app, ctx.ownerToken, { patient_id: ctx.activePatientId, category: 'other', title: 'Audit upload' }, { buffer: pdf(), name: 'audit.pdf' });
    expect(res.status).toBe(201);
    const entry = await waitForAudit({ action: 'create', entity_type: 'document', entity_id: res.body.data.id });
    expect(entry.changes).toBeNull();
    const changesStr = JSON.stringify(entry);
    expect(changesStr).not.toMatch(/file_path/);
  });

  it('records PUT as an update with a before/after diff for the changed fields only', async () => {
    const upload = await uploadAs(app, ctx.ownerToken, { patient_id: ctx.activePatientId, category: 'xray', title: 'Before title', tooth_numbers: [3] }, { buffer: jpeg(), name: 'x.jpg' });
    const id = upload.body.data.id;
    const res = await request(app).put(`/api/v1/documents/${id}`).set(bearer(ctx.ownerToken)).send({ title: 'After title', tooth_numbers: [3, 4] });
    expect(res.status).toBe(200);
    const entry = await waitForAudit({ action: 'update', entity_type: 'document', entity_id: id });
    expect(entry.changes).toMatchObject({
      title: { before: 'Before title', after: 'After title' },
    });
    const changes = entry.changes as Record<string, { before: unknown; after: unknown }>;
    expect(changes.tooth_numbers.before).toEqual([3]);
    expect(changes.tooth_numbers.after).toEqual([3, 4]);
    expect(JSON.stringify(entry)).not.toMatch(/file_path/);
  });

  it('records archive as a delete with the archived_at/archived_by diff', async () => {
    const upload = await uploadAs(app, ctx.ownerToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'archive-me.pdf' });
    const id = upload.body.data.id;
    const res = await request(app).delete(`/api/v1/documents/${id}`).set(bearer(ctx.ownerToken));
    expect(res.status).toBe(200);
    const entry = await waitForAudit({ action: 'delete', entity_type: 'document', entity_id: id });
    const changes = entry.changes as Record<string, { before: unknown; after: unknown }>;
    expect(changes.archived_at.before).toBeNull();
    expect(changes.archived_at.after).not.toBeNull();
    expect(changes.archived_by.before).toBeNull();
    expect(changes.archived_by.after).toBe(ctx.userId);
    expect(JSON.stringify(entry)).not.toMatch(/file_path/);
  });

  it('records restore as an update clearing archived_at/archived_by', async () => {
    const upload = await uploadAs(app, ctx.ownerToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'restore-me.pdf' });
    const id = upload.body.data.id;
    await request(app).delete(`/api/v1/documents/${id}`).set(bearer(ctx.ownerToken));
    await waitForAudit({ action: 'delete', entity_type: 'document', entity_id: id });
    const res = await request(app).post(`/api/v1/documents/${id}/restore`).set(bearer(ctx.ownerToken));
    expect(res.status).toBe(200);
    const entry = await waitForAudit({ action: 'update', entity_type: 'document', entity_id: id });
    const changes = entry.changes as Record<string, { before: unknown; after: unknown }>;
    expect(changes.archived_at.after).toBeNull();
    expect(changes.archived_by.after).toBeNull();
    expect(JSON.stringify(entry)).not.toMatch(/file_path/);
  }, 8000);

  it('records GET /:id and /download as a read, but nothing for the list', async () => {
    const upload = await uploadAs(app, ctx.ownerToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'read-me.pdf' });
    const id = upload.body.data.id;

    await request(app).get(`/api/v1/documents/${id}`).set(bearer(ctx.ownerToken));
    const detailRead = await waitForAudit({ action: 'read', entity_type: 'document', entity_id: id });
    expect(detailRead.changes).toBeNull();

    await request(app).get(`/api/v1/documents/${id}/download`).set(bearer(ctx.ownerToken));
    await waitForAudit({ action: 'read', entity_type: 'document', entity_id: id });

    const before = await expectNoAudit({ action: 'read', entity_type: 'document', entity_id: { not: id } as never, user_id: ctx.userId });
    await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents`).set(bearer(ctx.ownerToken));
    const after = await expectNoAudit({ action: 'read', entity_type: 'document', entity_id: { not: id } as never, user_id: ctx.userId });
    expect(after).toBe(before);
  });
});
