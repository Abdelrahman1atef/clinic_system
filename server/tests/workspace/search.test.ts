import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, today, dayFromToday, type CycleContext } from '../cycle/fixtures';
import { canonicalPhone } from '../../src/shared/phone';

/**
 * 021 US21 (FR-128–FR-130, MVP v1.16 §7 rule 14, research R36): find any patient by any detail — the header
 * (`GET /patients/search`) and full (`POST /patients/search`) searches match first/middle/last names (EN/AR),
 * file number, national ID, email, every phone (local and international, canonically), and the exact date of
 * birth for a `YYYY-MM-DD` query; the full search also filters nationality, gender, age range, tags, city,
 * referral source, status, file type, current insurance company and the last-visit range, AND-combined.
 */
describe('search across every identifier (021 US21)', () => {
  let ctx: CycleContext;
  let companyId: string;
  let patientA: string; // matched by most arms
  let patientB: string; // control, should not match

  const headerSearch = (token: string, q: string) => request(app).get('/api/v1/patients/search').set(bearer(token)).query({ q });
  const fullSearch = (token: string, body: Record<string, unknown>) => request(app).post('/api/v1/patients/search').set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    // The search's local-form phone match needs the branch's dialling code (013 B008-1 pattern).
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { country: 'SA' } });
    const company = await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Gulf Health', is_active: true } });
    companyId = company.id;

    const a = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'P-SRCH-1', first_name: 'Yousef', middle_name: 'Khaled', last_name: 'Nasser',
        first_name_ar: 'يوسف', middle_name_ar: 'خالد', last_name_ar: 'ناصر', national_id: '1099988877', email: 'yousef.nasser@example.com',
        phone: '+966500112233', phone_normalized: canonicalPhone('+966500112233', 'SA'),
        phone_secondary: '+966500445566', phone_secondary_normalized: canonicalPhone('+966500445566', 'SA'),
        whatsapp_number: '+966500778899', whatsapp_normalized: canonicalPhone('+966500778899', 'SA'),
        date_of_birth: new Date('1990-05-14T00:00:00.000Z'), gender: 'male', nationality: 'SA', city: 'Riyadh', referral_source: 'referral',
        tags: ['vip'], status: 'active', last_visit_date: new Date(`${today()}T00:00:00.000Z`),
      },
    });
    patientA = a.id;
    await prisma.patientCoverage.create({
      data: { patient_id: a.id, file_type: 'insurance', insurance_company_id: companyId, card_expiry: new Date(`${dayFromToday(200)}T00:00:00.000Z`), recorded_by: ctx.userId, is_current: true },
    });

    const b = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'P-SRCH-2', first_name: 'Mona', last_name: 'Adel', phone: '+966511223344',
        date_of_birth: new Date('1985-01-01T00:00:00.000Z'), gender: 'female', nationality: 'EG', city: 'Jeddah', referral_source: 'walk_in',
        status: 'active', last_visit_date: new Date(`${dayFromToday(-400)}T00:00:00.000Z`),
      },
    });
    patientB = b.id;
  });
  afterAll(disconnectDb);

  describe('header search (GET /patients/search)', () => {
    it.each([
      ['first name EN', 'Yousef'],
      ['middle name EN', 'Khaled'],
      ['last name EN', 'Nasser'],
      ['first name AR', 'يوسف'],
      ['middle name AR', 'خالد'],
      ['last name AR', 'ناصر'],
      ['file number', 'P-SRCH-1'],
      ['national ID', '1099988877'],
      ['email', 'yousef.nasser@example.com'],
      ['primary phone, international', '+966500112233'],
      ['primary phone, local', '0500112233'],
      ['secondary phone, international', '+966500445566'],
      ['whatsapp number, international', '+966500778899'],
      ['date of birth (YYYY-MM-DD)', '1990-05-14'],
    ])('matches by %s', async (_label, q) => {
      const res = await headerSearch(ctx.receptionist.token, q);
      expect(res.status).toBe(200);
      const ids = (res.body.data as { id: string }[]).map((p) => p.id);
      expect(ids).toContain(patientA);
      expect(ids).not.toContain(patientB);
    });

    it('carries photo URL, national ID and age', async () => {
      const res = await headerSearch(ctx.receptionist.token, 'Yousef');
      const found = (res.body.data as Record<string, unknown>[]).find((p) => p.id === patientA);
      expect(found).toMatchObject({ national_id: '1099988877', photo_url: null });
      expect(typeof found!.age).toBe('number');
      expect(found!.age).toBeGreaterThan(30);
    });
  });

  describe('full search (POST /patients/search)', () => {
    it('matches the same identifiers as the header search', async () => {
      for (const q of ['Khaled', 'خالد', '1099988877', 'yousef.nasser@example.com', '+966500445566', '1990-05-14']) {
        const res = await fullSearch(ctx.receptionist.token, { q, take: 20 });
        expect(res.status).toBe(200);
        expect(res.body.data.items.map((p: { id: string }) => p.id)).toContain(patientA);
      }
    });

    it('filters nationality, gender, age range, tags, city, referral source, status — AND-combined', async () => {
      const res = await fullSearch(ctx.receptionist.token, {
        nationality: 'SA', gender: 'male', min_age: 30, max_age: 40, tags: ['vip'], city: 'Riyadh', referral_source: 'referral', status: 'active',
      });
      expect(res.status).toBe(200);
      expect(res.body.data.items.map((p: { id: string }) => p.id)).toEqual([patientA]);

      const mismatch = await fullSearch(ctx.receptionist.token, { nationality: 'SA', gender: 'female' });
      expect(mismatch.body.data.items.map((p: { id: string }) => p.id)).not.toContain(patientA);
    });

    it('filters file type and current insurance company', async () => {
      const res = await fullSearch(ctx.receptionist.token, { file_type: 'insurance', insurance_company_id: companyId });
      expect(res.status).toBe(200);
      expect(res.body.data.items.map((p: { id: string }) => p.id)).toEqual([patientA]);

      const cashOnly = await fullSearch(ctx.receptionist.token, { file_type: 'cash' });
      expect(cashOnly.body.data.items.map((p: { id: string }) => p.id)).not.toContain(patientA);
    });

    it('filters the last-visit range', async () => {
      const inRange = await fullSearch(ctx.receptionist.token, { last_visit_from: dayFromToday(-1), last_visit_to: dayFromToday(1) });
      expect(inRange.body.data.items.map((p: { id: string }) => p.id)).toContain(patientA);
      expect(inRange.body.data.items.map((p: { id: string }) => p.id)).not.toContain(patientB);

      const old = await fullSearch(ctx.receptionist.token, { last_visit_from: dayFromToday(-500), last_visit_to: dayFromToday(-300) });
      expect(old.body.data.items.map((p: { id: string }) => p.id)).toEqual([patientB]);
    });

    it('caps `take` at 100', async () => {
      const res = await fullSearch(ctx.receptionist.token, { take: 500 });
      expect(res.status).toBe(400);
    });

    it('results carry photo URL, national ID and age', async () => {
      const res = await fullSearch(ctx.receptionist.token, { q: 'Yousef' });
      const found = (res.body.data.items as Record<string, unknown>[]).find((p) => p.id === patientA);
      expect(found).toMatchObject({ national_id: '1099988877', photo_url: null });
      expect(typeof found!.age).toBe('number');
    });
  });
});
