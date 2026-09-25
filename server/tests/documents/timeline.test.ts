import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedDocumentsContext, uploadAs, pdf, type DocumentsContext } from './fixtures';

describe('GET /patients/:id/timeline — document items (US5)', () => {
  let ctx: DocumentsContext;
  let publicId: string;
  let privateId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDocumentsContext(app);

    const pub = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other', title: 'Public doc' }, { buffer: pdf(), name: 'pub.pdf' });
    const priv = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other', is_private: true }, { buffer: pdf(), name: 'priv.pdf' });
    publicId = pub.body.data.id;
    privateId = priv.body.data.id;
  });
  afterAll(disconnectDb);

  it('lists document items with the right shape', async () => {
    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/timeline`).set(bearer(ctx.doctorToken));
    const item = res.body.data.items.find((i: { ref: { entity_type: string; id: string } }) => i.ref.entity_type === 'document' && i.ref.id === publicId);
    expect(item).toBeDefined();
    expect(item.type).toBe('document');
    expect(item.title_key).toBe('timeline.document');
    expect(item.title_params.title).toBe('Public doc');
    expect(item.status).toBe('other');
    expect(item.actor.id).toBe(ctx.doctorUserId);
  });

  it('types=document filters to document items only', async () => {
    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/timeline?types=document`).set(bearer(ctx.doctorToken));
    expect(res.body.data.items.every((i: { type: string }) => i.type === 'document')).toBe(true);
    expect(res.body.data.items.length).toBeGreaterThanOrEqual(2);
  });

  it('private items only for the provider doctor/owner/admin', async () => {
    const asDoctor = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/timeline?types=document`).set(bearer(ctx.doctorToken));
    expect(asDoctor.body.data.items.some((i: { ref: { id: string } }) => i.ref.id === privateId)).toBe(true);

    const asAssistant = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/timeline?types=document`).set(bearer(ctx.assistantToken));
    expect(asAssistant.body.data.items.some((i: { ref: { id: string } }) => i.ref.id === privateId)).toBe(false);
    expect(asAssistant.body.data.items.some((i: { ref: { id: string } }) => i.ref.id === publicId)).toBe(true);
  });

  it('archived documents never appear on the timeline', async () => {
    const doc = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'toarchive.pdf' });
    await request(app).delete(`/api/v1/documents/${doc.body.data.id}`).set(bearer(ctx.doctorToken));
    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/timeline?types=document`).set(bearer(ctx.doctorToken));
    expect(res.body.data.items.some((i: { ref: { id: string } }) => i.ref.id === doc.body.data.id)).toBe(false);
  });

  it('the receptionist (no documents:read) gets no document items and no document in types', async () => {
    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/timeline`).set(bearer(ctx.receptionistToken));
    expect(res.body.data.items.some((i: { type: string }) => i.type === 'document')).toBe(false);
    expect(res.body.data.types).not.toContain('document');
  });
});
