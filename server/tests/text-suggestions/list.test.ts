import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, type SeededContext } from '../setup/auth';
import { foldSearchText } from '../../src/shared/arabic';
import type { TextSuggestionContext, TextSuggestionLanguage } from '@prisma/client';

const API = '/api/v1/text-suggestions';

/** 040 (MVP v1.36 §3 S3, S4, S7): what the dialog lists, the folded search, and the managers' list. */
describe('text suggestions: list, search and manage', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let doctor: { userId: string; token: string };
  let otherDoctor: { userId: string; token: string };

  const row = (data: {
    title: string; body?: string; context?: TextSuggestionContext; language?: TextSuggestionLanguage; user_id?: string | null;
    sort_order?: number; is_active?: boolean; deleted_at?: Date | null;
  }) => {
    const body = data.body ?? data.title;
    return prisma.textSuggestion.create({
      data: {
        organization_id: ctx.organizationId, context: data.context ?? 'chief_complaint', language: data.language ?? 'en', title: data.title, body,
        user_id: data.user_id ?? null, sort_order: data.sort_order ?? 0, is_active: data.is_active ?? true, deleted_at: data.deleted_at ?? null,
        search_text: foldSearchText(`${data.title} ${body}`),
      },
    });
  };
  const list = (token: string, query: string) => request(app).get(`${API}?${query}`).set(bearer(token));
  const titles = (res: request.Response) => (res.body.data.items as Array<{ title: string }>).map((i) => i.title);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    doctor = await createUserWithRoles(app, ctx, ['doctor']);
    otherDoctor = await createUserWithRoles(app, ctx, ['doctor']);

    await row({ title: 'Pain on chewing', body: 'Pain on chewing on the lower left for one week.', sort_order: 20 });
    await row({ title: 'ألم عند المضغ', body: 'ألم عند المضغ في الجهة اليسرى السفلية منذ ٣ أيام.', language: 'ar', sort_order: 10 });
    await row({ title: 'Bleeding gums', body: 'Bleeding gums when brushing.', sort_order: 20 });
    await row({ title: 'Switched off', is_active: false, sort_order: 30 });
    await row({ title: 'Removed', deleted_at: new Date() });
    await row({ title: 'Other kind of field', context: 'examination_notes' });
    await row({ title: 'Doctor phrase', user_id: doctor.userId, sort_order: 0 });
    await row({ title: 'Doctor removed phrase', user_id: doctor.userId, deleted_at: new Date() });
    await row({ title: 'Colleague phrase', user_id: otherDoctor.userId });
  });
  afterAll(disconnectDb);

  it('lists the active clinic suggestions of the context and the caller\'s own, each with its scope, clinic first in order', async () => {
    const res = await list(doctor.token, 'context=chief_complaint');
    expect(res.status).toBe(200);
    expect(titles(res)).toEqual(['ألم عند المضغ', 'Bleeding gums', 'Pain on chewing', 'Doctor phrase']);
    const items = res.body.data.items as Array<Record<string, unknown>>;
    expect(items.map((i) => i.scope)).toEqual(['clinic', 'clinic', 'clinic', 'mine']);
    expect(items[0]).toMatchObject({ context: 'chief_complaint', language: 'ar', is_active: true, sort_order: 10 });
    expect(items[0]).not.toHaveProperty('user_id');
    expect(items[0]).not.toHaveProperty('search_text');

    // Another doctor sees the clinic's rows and their own only.
    expect(titles(await list(otherDoctor.token, 'context=chief_complaint'))).toEqual(['ألم عند المضغ', 'Bleeding gums', 'Pain on chewing', 'Colleague phrase']);
  });

  it('needs a known context (400)', async () => {
    expect((await list(doctor.token, '')).status).toBe(400);
    expect((await list(doctor.token, 'context=nope')).status).toBe(400);
    expect((await list(doctor.token, `context=chief_complaint&q=${'x'.repeat(101)}`)).status).toBe(400);
  });

  it('searches by every folded word of the title or text (Arabic letter forms, diacritics and digits)', async () => {
    expect(titles(await list(doctor.token, `context=chief_complaint&q=${encodeURIComponent('chewing LOWER')}`))).toEqual(['Pain on chewing']);
    expect(titles(await list(doctor.token, `context=chief_complaint&q=${encodeURIComponent('الم المضغ')}`))).toEqual(['ألم عند المضغ']);
    expect(titles(await list(doctor.token, `context=chief_complaint&q=${encodeURIComponent('أَلم 3')}`))).toEqual(['ألم عند المضغ']);
    expect(titles(await list(doctor.token, `context=chief_complaint&q=${encodeURIComponent('phrase')}`))).toEqual(['Doctor phrase']);
    expect(titles(await list(doctor.token, `context=chief_complaint&q=${encodeURIComponent('100%_')}`))).toEqual([]);
  });

  it('lists the clinic-wide rows for managers — inactive included, deleted and personal ones never', async () => {
    const res = await request(app).get(`${API}/manage?context=chief_complaint`).set(bearer(ownerToken));
    expect(res.status).toBe(200);
    expect(titles(res)).toEqual(['ألم عند المضغ', 'Bleeding gums', 'Pain on chewing', 'Switched off']);
    expect((res.body.data.items as Array<{ scope: string }>).every((i) => i.scope === 'clinic')).toBe(true);

    const all = await request(app).get(`${API}/manage`).set(bearer(ownerToken));
    expect(titles(all)).toEqual(expect.arrayContaining(['Other kind of field', 'Switched off']));
    expect(titles(all)).not.toEqual(expect.arrayContaining(['Doctor phrase']));

    expect((await request(app).get(`${API}/manage?context=chief_complaint`).set(bearer(doctor.token))).status).toBe(200);
    expect((await request(app).get(`${API}/manage?context=nope`).set(bearer(ownerToken))).status).toBe(400);
  });
});
