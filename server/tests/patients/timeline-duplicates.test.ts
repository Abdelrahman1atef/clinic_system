import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';

const fieldsOf = (res: request.Response) => (res.body.error as { field: string }[]).map((e) => e.field).sort();

/** Spec §7 Module 3 completion (feature 008): numbering, duplicates, timeline, search, caching, minors. */
describe('patients: numbering, duplicates, timeline, search', () => {
  let ctx: SeededContext;
  let token: string;

  const register = (body: Record<string, unknown>) =>
    request(app).post('/api/v1/patients').set(bearer(token)).send({ branch_id: ctx.branchId, first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', date_of_birth: '1990-01-01', gender: 'male', ...body });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  it('numbers patients from a per-organisation counter with the organisation prefix, safely under concurrency', async () => {
    const first = await register({ phone: '+966500000010', first_name: 'One', last_name: 'A' });
    expect(first.status).toBe(201);
    expect(first.body.data.patient_number).toBe('P-00001');

    const burst = await Promise.all(Array.from({ length: 8 }, (_, i) => register({ phone: `+96650000010${i}`, first_name: `Burst${i}`, last_name: 'B' })));
    const numbers = burst.map((r) => r.body.data.patient_number as string);
    expect(new Set(numbers).size).toBe(8);
    expect(numbers.every((n) => /^P-\d{5}$/.test(n))).toBe(true);

    // Changing the organisation prefix applies to the next number; the counter continues.
    const prefix = await request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(token)).send({ patient_number_prefix: 'MC-' });
    expect(prefix.status).toBe(200);
    const next = await register({ phone: '+966500000200', first_name: 'Ten', last_name: 'C' });
    expect(next.body.data.patient_number).toBe('MC-00010');
    const bad = await request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(token)).send({ patient_number_prefix: 'toolongprefix-' });
    expect(bad.status).toBe(400);
    await request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(token)).send({ patient_number_prefix: 'P-' });
  });

  it('warns about duplicates (phone + name, case-insensitive, inactive included) without blocking', async () => {
    const original = await register({ phone: '+966500000300', first_name: 'Layla', last_name: 'Hassan' });
    expect(original.status).toBe(201);
    expect(original.body.data.possible_duplicates).toEqual([]);

    // the check tolerates spacing in the phone and casing in the names
    const check = await request(app).get('/api/v1/patients/duplicates?phone=%2B966%2050%20000%200300&first_name=layla&last_name=HASSAN').set(bearer(token));
    expect(check.status).toBe(200);
    expect(check.body.data.map((p: { id: string }) => p.id)).toEqual([original.body.data.id]);

    const again = await register({ phone: '+966500000300', first_name: 'layla', last_name: 'hassan' });
    expect(again.status).toBe(201);
    expect(again.body.data.possible_duplicates.map((p: { id: string }) => p.id)).toEqual([original.body.data.id]);

    await request(app).delete(`/api/v1/patients/${original.body.data.id}`).set(bearer(token));
    const afterDelete = await request(app).get('/api/v1/patients/duplicates?phone=%2B966500000300&first_name=Layla&last_name=Hassan').set(bearer(token));
    expect(afterDelete.body.data.some((p: { id: string; status: string }) => p.id === original.body.data.id && p.status === 'inactive')).toBe(true);

    const none = await request(app).get('/api/v1/patients/duplicates?phone=%2B966599999999&first_name=Nobody&last_name=Here').set(bearer(token));
    expect(none.body.data).toEqual([]);
    const invalid = await request(app).get('/api/v1/patients/duplicates?phone=&first_name=x').set(bearer(token));
    expect(invalid.status).toBe(400);
    expect(fieldsOf(invalid)).toEqual(['last_name', 'phone']);
  });

  it('requires an emergency contact for minors', async () => {
    const minor = await register({ phone: '+966500000400', first_name: 'Kid', last_name: 'Young', date_of_birth: '2020-01-01' });
    expect(minor.status).toBe(400);
    expect(fieldsOf(minor)).toEqual(['emergency_contact_name', 'emergency_contact_phone']);
    expect((minor.body.error as { message: string }[])[0].message).toBe(msg('errors.minor_emergency_contact'));

    const ok = await register({ phone: '+966500000400', first_name: 'Kid', last_name: 'Young', date_of_birth: '2020-01-01', emergency_contact_name: 'Parent', emergency_contact_phone: '+966500000401' });
    expect(ok.status).toBe(201);
    const adult = await register({ phone: '+966500000402', first_name: 'Grown', last_name: 'Up', date_of_birth: '1980-01-01' });
    expect(adult.status).toBe(201);
    // making an adult a minor on update re-checks the rule
    const demote = await putFresh(app, `/api/v1/patients/${adult.body.data.id}`, token, { date_of_birth: '2015-01-01' });
    expect(demote.status).toBe(400);
  });

  it('builds the unified timeline from appointments and the audit trail, filterable by type', async () => {
    await seedBranchCalendar(ctx);
    const provider = await seedProvider(app, ctx);
    const patient = await register({ phone: '+966500000500', first_name: 'Time', last_name: 'Line' });
    const id = patient.body.data.id as string;
    const day = nextDate(1);
    const a1 = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: id, provider_id: provider.id, date: day, start_time: '09:00', chief_complaint: 'Pain' });
    const a2 = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: id, provider_id: provider.id, date: day, start_time: '10:00' });
    expect([a1.status, a2.status]).toEqual([201, 201]);
    await putFresh(app, `/api/v1/patients/${id}`, token, { city: 'Jeddah' });
    await waitForAudit({ action: 'update', entity_type: 'patient', entity_id: id });

    const timeline = await request(app).get(`/api/v1/patients/${id}/timeline`).set(bearer(token));
    expect(timeline.status).toBe(200);
    const items = timeline.body.data.items as { type: string; date: string; title_key: string; status: string; ref: { id: string } }[];
    expect(timeline.body.data.types).toEqual(expect.arrayContaining(['appointment', 'audit']));
    expect(items.filter((i) => i.type === 'appointment').map((i) => i.ref.id).sort()).toEqual([a1.body.data.id, a2.body.data.id].sort());
    expect(items.some((i) => i.type === 'audit' && i.title_key === 'timeline.audit_update')).toBe(true);
    for (let i = 1; i < items.length; i++) expect(items[i - 1].date >= items[i].date).toBe(true);

    const only = await request(app).get(`/api/v1/patients/${id}/timeline?types=appointment`).set(bearer(token));
    expect(only.body.data.items.every((i: { type: string }) => i.type === 'appointment')).toBe(true);
    expect(only.body.data.items).toHaveLength(2);

    const appts = await request(app).get(`/api/v1/patients/${id}/appointments?take=1`).set(bearer(token));
    expect(appts.body.data).toMatchObject({ total: 2, take: 1 });
    expect(appts.body.data.items).toHaveLength(1);

    const balance = await request(app).get(`/api/v1/patients/${id}/balance`).set(bearer(token));
    expect(balance.body.data).toMatchObject({ billed: '0.00', paid: '0.00', credits: '0.00', outstanding: '0.00', insurer_pending: '0.00' });

    // profile cache: the profile's recent appointments reflect a change made through the appointment module
    const before = await request(app).get(`/api/v1/patients/${id}`).set(bearer(token));
    expect(before.body.data.appointments).toHaveLength(2);
    await request(app).delete(`/api/v1/appointments/${a2.body.data.id}`).set(bearer(token)).send({ cancellation_reason: 'x' });
    const after = await request(app).get(`/api/v1/patients/${id}`).set(bearer(token));
    expect(after.body.data.appointments.find((a: { id: string }) => a.id === a2.body.data.id).status).toBe('cancelled');

    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'O', code: 'O' } });
    const stranger = await prisma.patient.create({ data: { branch_id: otherBranch.id, patient_number: 'X-1', first_name: 'S', last_name: 'T', phone: '+966500000600' } });
    expect((await request(app).get(`/api/v1/patients/${stranger.id}/timeline`).set(bearer(token))).status).toBe(404);
    expect((await request(app).get(`/api/v1/patients/${stranger.id}`).set(bearer(token))).status).toBe(404);
  });

  it('runs advanced searches with filters and pagination', async () => {
    await register({ phone: '+966500000700', first_name: 'Vip', last_name: 'Female', gender: 'female', tags: ['vip'], date_of_birth: '1990-01-01', city: 'Riyadh' });
    await register({ phone: '+966500000701', first_name: 'Vip', last_name: 'Male', gender: 'male', tags: ['vip', 'ortho'], date_of_birth: '1985-01-01' });
    await register({ phone: '+966500000702', first_name: 'Plain', last_name: 'Adult', gender: 'female', date_of_birth: '2000-01-01' });

    const vip = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ tags: ['vip'] });
    expect(vip.status).toBe(200);
    expect(vip.body.data.total).toBe(2);
    const vipFemale = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ tags: ['vip'], gender: 'female' });
    expect(vipFemale.body.data.items.map((p: { last_name: string }) => p.last_name)).toEqual(['Female']);
    const older = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ min_age: 38 });
    expect(older.body.data.items.every((p: { date_of_birth: string }) => new Date(p.date_of_birth).getUTCFullYear() <= 1988)).toBe(true);
    expect(older.body.data.total).toBeGreaterThanOrEqual(1);
    const city = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ city: 'riyadh' });
    expect(city.body.data.items.map((p: { last_name: string }) => p.last_name)).toEqual(['Female']);
    const paged = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ take: 2, skip: 0 });
    expect(paged.body.data.items).toHaveLength(2);
    expect(paged.body.data.total).toBeGreaterThan(2);
    const invalid = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ gender: 'x', min_age: -1, take: 500 });
    expect(invalid.status).toBe(400);
    expect(fieldsOf(invalid)).toEqual(['gender', 'min_age', 'take']);

    const doctor = await createUserWithRoles(app, ctx, ['doctor']);
    expect((await request(app).post('/api/v1/patients/search').set(bearer(doctor.token)).send({})).status).toBe(200);
    const accountant = await createUserWithRoles(app, ctx, ['accountant']);
    expect((await request(app).get('/api/v1/patients/duplicates?phone=1&first_name=a&last_name=b').set(bearer(accountant.token))).status).toBe(200);
  });

  // ---- 013 B008-1 (MVP v1.5 §7 rule 3), B008-4 --------------------------------------------------
  it('finds a patient by any phone format and flags duplicates across formats (B008-1)', async () => {
    const stored = await register({ phone: '+966 50 123 4567', first_name: 'Format', last_name: 'Tester' });
    expect(stored.status).toBe(201);
    const id = stored.body.data.id as string;
    expect(stored.body.data.phone).toBe('+966 50 123 4567');

    for (const q of ['0501234567', '966501234567', '+966 50 123 4567', '050-123-4567', '501234567']) {
      const quick = await request(app).get(`/api/v1/patients/search?q=${encodeURIComponent(q)}`).set(bearer(token));
      expect({ q, ids: quick.body.data.map((p: { id: string }) => p.id) }).toEqual({ q, ids: expect.arrayContaining([id]) });
      const advanced = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ q });
      expect({ q, ids: advanced.body.data.items.map((p: { id: string }) => p.id) }).toEqual({ q, ids: expect.arrayContaining([id]) });
    }

    const dup = await register({ phone: '0501234567', first_name: 'format', last_name: 'TESTER' });
    expect(dup.body.data.possible_duplicates.map((p: { id: string }) => p.id)).toEqual([id]);
    const check = await request(app).get('/api/v1/patients/duplicates?phone=0501234567&first_name=Format&last_name=Tester').set(bearer(token));
    expect(check.body.data.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([id]));
  });

  it('keeps a foreign number in its own country code (B008-1 edge case)', async () => {
    const egyptian = await register({ phone: '+20 10 1234 5678', first_name: 'Nile', last_name: 'Visitor' });
    const local = await request(app).get('/api/v1/patients/search?q=01012345678').set(bearer(token));
    expect(local.body.data.map((p: { id: string }) => p.id)).not.toContain(egyptian.body.data.id);
    const intl = await request(app).get(`/api/v1/patients/search?q=${encodeURIComponent('+201012345678')}`).set(bearer(token));
    expect(intl.body.data.map((p: { id: string }) => p.id)).toContain(egyptian.body.data.id);
  });

  it('filters the list by every status with status=all; no status still means active (B008-4)', async () => {
    const inactive = await register({ phone: '+966500000800', first_name: 'Gone', last_name: 'Away' });
    await request(app).delete(`/api/v1/patients/${inactive.body.data.id}`).set(bearer(token));
    const deceased = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'D-1', first_name: 'Late', last_name: 'Patient', phone: '+966500000801', status: 'deceased' } });

    const all = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ status: 'all', take: 100 });
    expect(all.status).toBe(200);
    const statuses = new Set(all.body.data.items.map((p: { status: string }) => p.status));
    expect([...statuses].sort()).toEqual(['active', 'deceased', 'inactive']);
    expect(all.body.data.items.map((p: { id: string }) => p.id)).toContain(deceased.id);

    const def = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ take: 100 });
    expect(def.body.data.items.every((p: { status: string }) => p.status === 'active')).toBe(true);
    const onlyActive = await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ status: 'active', take: 100 });
    expect(onlyActive.body.data.total).toBe(def.body.data.total);
    expect((await request(app).post('/api/v1/patients/search').set(bearer(token)).send({ status: 'bogus' })).status).toBe(400);
  });
});
