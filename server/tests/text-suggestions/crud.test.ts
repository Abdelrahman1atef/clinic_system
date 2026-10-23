import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { MAX_PERSONAL_PER_USER } from '../../src/modules/text-suggestion/text-suggestion.constants';

const API = '/api/v1/text-suggestions';

const mine = (over: Record<string, unknown> = {}) => ({
  context: 'chief_complaint', language: 'en', title: 'Pain on chewing', body: 'Pain on chewing on the lower left for one week.', scope: 'mine', ...over,
});

/** 040 (MVP v1.36 §3 S6–S10): personal suggestions by their owner, clinic-wide ones with Text Suggestions Write. */
describe('text suggestions: create / update / delete', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let doctor: { userId: string; token: string };
  let otherDoctor: { userId: string; token: string };
  let receptionist: { userId: string; token: string };

  const post = (token: string, body: Record<string, unknown>) => request(app).post(API).set(bearer(token)).send(body);
  const put = (token: string, id: string, body: Record<string, unknown>) => request(app).put(`${API}/${id}`).set(bearer(token)).send(body);
  const del = (token: string, id: string) => request(app).delete(`${API}/${id}`).set(bearer(token));

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    doctor = await createUserWithRoles(app, ctx, ['doctor']);
    otherDoctor = await createUserWithRoles(app, ctx, ['doctor']);
    receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
  });
  afterAll(disconnectDb);

  it('lets a member keep a personal suggestion: 201, owned by them, trimmed, folded for search and audited', async () => {
    const res = await post(doctor.token, mine({ title: '  Pain on chewing  ', body: '  ألم عند المضغ منذ أسبوع  ', language: 'ar' }));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ context: 'chief_complaint', language: 'ar', title: 'Pain on chewing', body: 'ألم عند المضغ منذ أسبوع', scope: 'mine', is_active: true });
    expect(res.body.data).not.toHaveProperty('search_text');
    expect(res.body.data).not.toHaveProperty('organization_id');
    const row = await prisma.textSuggestion.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(row).toMatchObject({ user_id: doctor.userId, organization_id: ctx.organizationId, seed_key: null, deleted_at: null });
    expect(row.search_text).toBe('pain on chewing الم عند المضغ منذ اسبوع');
    expect(await waitForAudit({ entity_type: 'text_suggestion', entity_id: row.id, action: 'create' })).toBeTruthy();

    // Every role holds Text Suggestions Read, so the front desk keeps its own as well.
    expect((await post(receptionist.token, mine({ context: 'appointment_notes' }))).status).toBe(201);
  });

  it('refuses an empty or too long title or text and an unknown context, language or scope (400)', async () => {
    for (const body of [
      mine({ title: '   ' }),
      mine({ title: 'x'.repeat(81) }),
      mine({ body: '' }),
      mine({ body: 'x'.repeat(2001) }),
      mine({ context: 'patient_secrets' }),
      mine({ language: 'fr' }),
      mine({ scope: 'everyone' }),
      mine({ scope: undefined }),
      mine({ context: undefined }),
    ]) {
      const res = await post(doctor.token, body);
      expect(res.status).toBe(400);
    }
    expect((await post(doctor.token, mine({ title: 'x'.repeat(80), body: 'y'.repeat(2000) }))).status).toBe(201);
  });

  it('creates a clinic-wide suggestion only with Text Suggestions Write', async () => {
    const clinic = await post(ownerToken, mine({ scope: 'clinic', title: 'Clinic sentence' }));
    expect(clinic.status).toBe(201);
    expect(clinic.body.data.scope).toBe('clinic');
    expect((await prisma.textSuggestion.findUniqueOrThrow({ where: { id: clinic.body.data.id } })).user_id).toBeNull();

    const refused = await post(doctor.token, mine({ scope: 'clinic' }));
    expect(refused.status).toBe(403);
    expect(refused.body.status).toBe('error');
  });

  it('puts a new suggestion after the others of its list', async () => {
    const first = await post(ownerToken, mine({ scope: 'clinic', context: 'follow_up_notes', title: 'First' }));
    const second = await post(ownerToken, mine({ scope: 'clinic', context: 'follow_up_notes', title: 'Second' }));
    expect(second.body.data.sort_order).toBeGreaterThan(first.body.data.sort_order);
  });

  it('lets the owner edit and delete their own suggestion; to anyone else it does not exist (404)', async () => {
    const created = (await post(doctor.token, mine({ title: 'Mine to edit' }))).body.data;

    expect((await put(otherDoctor.token, created.id, { title: 'Taken' })).status).toBe(404);
    // Private: not even the Owner of the clinic edits or deletes someone's personal suggestion.
    expect((await put(ownerToken, created.id, { title: 'Taken' })).status).toBe(404);
    expect((await del(ownerToken, created.id)).status).toBe(404);

    const edited = await put(doctor.token, created.id, { title: 'Swelling', body: 'Swelling of the gum for two days.', language: 'en', context: 'examination_notes' });
    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({ title: 'Swelling', context: 'examination_notes', scope: 'mine' });
    const row = await prisma.textSuggestion.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.search_text).toBe('swelling swelling of the gum for two days.');
    const updated = await waitForAudit({ entity_type: 'text_suggestion', entity_id: created.id, action: 'update' });
    expect(JSON.stringify(updated.changes)).toContain('Swelling');
    expect(JSON.stringify(updated.changes)).not.toContain('search_text');

    expect((await del(otherDoctor.token, created.id)).status).toBe(404);
    const removed = await del(doctor.token, created.id);
    expect(removed.status).toBe(200);
    expect((await prisma.textSuggestion.findUniqueOrThrow({ where: { id: created.id } })).deleted_at).not.toBeNull();
    expect(await waitForAudit({ entity_type: 'text_suggestion', entity_id: created.id, action: 'delete' })).toBeTruthy();
    // Deleted is gone for good.
    expect((await del(doctor.token, created.id)).status).toBe(404);
    expect((await put(doctor.token, created.id, { title: 'Back' })).status).toBe(404);
  });

  it('edits, deactivates and deletes clinic-wide suggestions with Write only (403 otherwise)', async () => {
    const created = (await post(ownerToken, mine({ scope: 'clinic', title: 'Clinic row' }))).body.data;
    expect((await put(doctor.token, created.id, { title: 'Doctor edit' })).status).toBe(403);
    expect((await del(doctor.token, created.id)).status).toBe(403);

    const res = await put(ownerToken, created.id, { is_active: false, sort_order: 5 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ is_active: false, sort_order: 5, scope: 'clinic' });
    expect((await put(ownerToken, created.id, { sort_order: -1 })).status).toBe(400);
    expect((await put(ownerToken, created.id, { title: '' })).status).toBe(400);
    expect((await del(ownerToken, created.id)).status).toBe(200);
  });

  it('answers 404 for an unknown suggestion and 400 for a malformed id', async () => {
    expect((await put(ownerToken, '00000000-0000-4000-8000-00000000abcd', { title: 'x' })).status).toBe(404);
    expect((await put(ownerToken, 'not-a-uuid', { title: 'x' })).status).toBe(400);
  });

  it(`keeps at most ${MAX_PERSONAL_PER_USER} personal suggestions per person (409)`, async () => {
    const user = await createUserWithRoles(app, ctx, ['assistant']);
    await prisma.textSuggestion.createMany({
      data: Array.from({ length: MAX_PERSONAL_PER_USER }, (_, i) => ({
        organization_id: ctx.organizationId, user_id: user.userId, context: 'clinical_notes' as const, language: 'en' as const,
        title: `Note ${i}`, body: `Note ${i}`, search_text: `note ${i}`,
      })),
    });
    const res = await post(user.token, mine());
    expect(res.status).toBe(409);
    // A deleted one frees a place.
    const one = await prisma.textSuggestion.findFirstOrThrow({ where: { user_id: user.userId } });
    await prisma.textSuggestion.update({ where: { id: one.id }, data: { deleted_at: new Date() } });
    expect((await post(user.token, mine())).status).toBe(201);
  });
});
