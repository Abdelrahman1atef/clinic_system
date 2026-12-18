import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, type SeededContext } from '../setup/auth';
import { startAudit, expectNoAudit } from '../setup/audit';
import { msg, msgWith } from '../setup/i18n';
import { parseDate } from '../../src/shared/time';
import { GENDERS, REFERRAL_SOURCES } from '../../src/shared/segment-filters';
import { SEGMENT_LIMITS } from '../../src/modules/segment/segment.constants';

/**
 * 024 T014 (MVP v1.19 §14 rules 8 and 10, research R4; contracts/endpoints.md *Segments*): `POST /segments/preview` —
 * the count, the marketing reach per channel (marketing consent, the channel's opt-in, a usable recipient) and the first
 * 20 patients by number; filter refusals name the condition; `GET /segments/options` — the organisation's known values.
 * Segmentation Read (Owner, Admin) only; nothing is stored or audited.
 */
describe('segment preview and known values', () => {
  let ctx: SeededContext;
  let owner: string;
  let admin: string;
  const others = {} as Record<'receptionist' | 'doctor' | 'assistant' | 'accountant', string>;
  let branchB: string;
  let counter = 0;

  const preview = (token: string, filters: unknown) => request(app).post('/api/v1/segments/preview').set(bearer(token)).send({ filters });
  const options = (token: string) => request(app).get('/api/v1/segments/options').set(bearer(token));
  const fieldErrors = (res: request.Response) => res.body.error as { field: string; message: string }[];

  type Data = Partial<{
    gender: 'male' | 'female' | 'other'; date_of_birth: string; city: string | null; country: string | null; nationality: string | null;
    tags: string[]; phone: string; whatsapp_number: string | null; email: string | null; status: 'active' | 'inactive' | 'deceased'; branch_id: string;
    first_name_ar: string; last_name_ar: string;
  }>;

  const createPatient = async (number: string, data: Data = {}, organizationBranch?: string) => {
    counter += 1;
    const { date_of_birth = '1980-06-15', ...rest } = data;
    return prisma.patient.create({
      data: {
        branch_id: organizationBranch ?? ctx.branchId,
        patient_number: number,
        first_name: `First${number}`,
        last_name: 'Patient',
        phone: `+9665001${String(10_000 + counter).slice(-5)}`,
        gender: 'female',
        ...rest,
        date_of_birth: parseDate(date_of_birth),
      },
    });
  };

  const consent = (patientId: string, flags: Partial<Record<'whatsapp_opt_in' | 'sms_opt_in' | 'email_opt_in' | 'marketing_opt_in', boolean>>) =>
    prisma.marketingConsent.create({ data: { patient_id: patientId, ...flags } });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    owner = await loginAs(app);
    admin = (await createUserWithRoles(app, ctx, ['admin'])).token;
    for (const slug of ['receptionist', 'doctor', 'assistant', 'accountant'] as const) others[slug] = (await createUserWithRoles(app, ctx, [slug])).token;
    branchB = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', name_ar: 'الشمال', code: 'NORTH' } })).id;

    // 23 patients of one tag: the sample stops at 20, ordered by patient number.
    for (let i = 23; i >= 1; i--) await createPatient(`B-${String(i).padStart(3, '0')}`, { tags: ['bulk'] });

    // Marketing reach (research R4): consent → channel opt-in → a usable recipient.
    const e1 = await createPatient('E-1', { tags: ['elig'], email: 'e1@test.clinic', first_name_ar: 'سارة', last_name_ar: 'أحمد' });
    await consent(e1.id, { marketing_opt_in: true });
    const e2 = await createPatient('E-2', { tags: ['elig'] });
    await consent(e2.id, { marketing_opt_in: true, whatsapp_opt_in: false });
    // A WhatsApp number that cannot be made canonical is not replaced by the phone (no WhatsApp, SMS still fine).
    const e3 = await createPatient('E-3', { tags: ['elig'], whatsapp_number: '12345', email: 'e3@test.clinic' });
    await consent(e3.id, { marketing_opt_in: true });
    const e4 = await createPatient('E-4', { tags: ['elig'], email: 'e4@test.clinic' });
    await consent(e4.id, { marketing_opt_in: false });
    await createPatient('E-5', { tags: ['elig'], email: 'e5@test.clinic' });
    const e6 = await createPatient('E-6', { tags: ['elig'], phone: '000', email: 'e6@test.clinic' });
    await consent(e6.id, { marketing_opt_in: true });

    // Known values: the most frequent spelling of each city / tag, active patients of the organisation only.
    await createPatient('K-1', { city: 'Riyadh', country: 'Saudi Arabia', nationality: 'SA', tags: ['VIP'] });
    await createPatient('K-2', { city: 'Riyadh', country: 'Saudi Arabia', nationality: 'SA', tags: ['VIP', 'Ortho'] });
    await createPatient('K-3', { city: 'riyadh ', country: 'saudi arabia', nationality: 'EG', tags: ['vip'] });
    await createPatient('K-4', { city: 'Jeddah', country: 'Egypt', nationality: 'EG', tags: ['Ortho'], branch_id: branchB });
    await createPatient('K-5', { city: 'Jeddah', nationality: 'JO' });
    await createPatient('K-6', { city: 'Abha' });
    await createPatient('K-7', { city: 'Dammam', country: 'Kuwait', nationality: 'KW', tags: ['Inactive tag'], status: 'inactive' });
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other-prev@test.clinic', phone: '+966500000099' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Elsewhere', code: 'ELSE' } });
    await createPatient('O-1', { city: 'Tabuk', country: 'Oman', nationality: 'OM', tags: ['Foreign'] }, otherBranch.id);
  });
  afterAll(disconnectDb);

  describe('POST /segments/preview', () => {
    it('returns the count, the marketing reach and the first 20 patients by patient number', async () => {
      const res = await preview(owner, { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'bulk' }] });
      expect(res.status).toBe(200);
      expect(Object.keys(res.body.data).sort()).toEqual(['count', 'marketing', 'sample']);
      expect(res.body.data.count).toBe(23);
      expect(res.body.data.marketing).toEqual({ opted_in: 0, whatsapp: 0, sms: 0, email: 0 });
      const sample = res.body.data.sample as Record<string, unknown>[];
      expect(sample).toHaveLength(SEGMENT_LIMITS.SAMPLE_SIZE);
      expect(sample.map((p) => p.patient_number)).toEqual(Array.from({ length: 20 }, (_, i) => `B-${String(i + 1).padStart(3, '0')}`));
      expect(Object.keys(sample[0]).sort()).toEqual(
        ['id', 'patient_number', 'name', 'name_ar', 'gender', 'age', 'phone', 'city', 'last_visit_date', 'total_visits', 'outstanding_balance', 'marketing_opt_in'].sort()
      );
      expect(sample[0]).toMatchObject({ name: 'FirstB-001 Patient', name_ar: null, gender: 'female', total_visits: 0, outstanding_balance: '0.00', marketing_opt_in: false, last_visit_date: null });
      expect(typeof sample[0].age).toBe('number');
    });

    it('counts who may receive marketing on each channel: consent, the channel opt-in, a usable recipient (research R4)', async () => {
      const res = await preview(owner, { conditions: [{ field: 'tags', operator: 'contains', value: 'elig' }] });
      expect(res.status).toBe(200);
      expect(res.body.data.count).toBe(6);
      expect(res.body.data.marketing).toEqual({ opted_in: 4, whatsapp: 1, sms: 3, email: 3 });
      const e1 = (res.body.data.sample as Record<string, unknown>[]).find((p) => p.patient_number === 'E-1');
      expect(e1).toMatchObject({ name_ar: 'سارة أحمد', marketing_opt_in: true });
    });

    it('counts every active patient of the organisation with no condition', async () => {
      const res = await preview(admin, { logic: 'OR', conditions: [] });
      expect(res.status).toBe(200);
      expect(res.body.data.count).toBe(23 + 6 + 6);
    });

    it('refuses an invalid filter naming the condition and the reason (422, nothing counted)', async () => {
      const res = await preview(owner, {
        logic: 'AND',
        conditions: [
          { field: 'gender', operator: 'eq', value: 'female' },
          { field: 'age', operator: 'contains', value: 30 },
          { field: 'age', operator: 'gt', value: 'abc' },
          { field: 'city', operator: 'in', value: [] },
          { field: 'age', operator: 'between', value: [50, 20] },
          { field: 'shoe_size', operator: 'eq', value: 42 },
        ],
      });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msg('errors.validation_error'));
      expect(fieldErrors(res)).toEqual([
        { field: 'filters.conditions[1]', message: msg('segment.filter.operator_not_allowed') },
        { field: 'filters.conditions[2]', message: msg('segment.filter.invalid_value') },
        { field: 'filters.conditions[3]', message: msg('segment.filter.empty_list') },
        { field: 'filters.conditions[4]', message: msg('segment.filter.range_order') },
        { field: 'filters.conditions[5]', message: msg('segment.filter.unknown_field') },
      ]);
    });

    it('refuses an unknown logic, too many conditions and a list over 50 values', async () => {
      const logic = await preview(owner, { logic: 'XOR', conditions: [] });
      expect(logic.status).toBe(422);
      expect(fieldErrors(logic)).toEqual([{ field: 'filters.logic', message: msg('segment.filter.invalid_logic') }]);

      const many = await preview(owner, { conditions: Array.from({ length: 21 }, () => ({ field: 'gender', operator: 'eq', value: 'male' })) });
      expect(many.status).toBe(422);
      expect(fieldErrors(many)).toEqual([{ field: 'filters.conditions', message: msgWith('segment.filter.too_many_conditions', { max: 20 }) }]);

      const long = await preview(owner, { conditions: [{ field: 'city', operator: 'in', value: Array.from({ length: 51 }, (_, i) => `C${i}`) }] });
      expect(long.status).toBe(422);
      expect(fieldErrors(long)).toEqual([{ field: 'filters.conditions[0]', message: msgWith('segment.filter.list_too_long', { max: 50 }) }]);

      const arabic = await preview(owner, { logic: 'XOR' }).set('Accept-Language', 'ar');
      expect(arabic.status).toBe(422);
      expect(fieldErrors(arabic)).toEqual([{ field: 'filters.logic', message: msg('segment.filter.invalid_logic', 'ar') }]);
    });

    it('refuses a missing or malformed filter', async () => {
      const missing = await request(app).post('/api/v1/segments/preview').set(bearer(owner)).send({});
      expect(missing.status).toBe(422);
      expect(fieldErrors(missing)).toEqual([{ field: 'filters', message: msg('segment.filter.invalid_value') }]);
      const list = await preview(owner, [{ field: 'gender' }]);
      expect(list.status).toBe(422);
      expect(fieldErrors(list)[0].field).toBe('filters');
    });

    it('stores nothing and records no audit entry', async () => {
      await preview(owner, { conditions: [] });
      expect(await prisma.savedSegment.count()).toBe(0);
      expect(await expectNoAudit({ entity_type: 'segment' })).toBe(0);
    });
  });

  describe('GET /segments/options', () => {
    it('returns the organisation’s known values: most frequent spelling, active patients only, enums and branches', async () => {
      const res = await options(owner);
      expect(res.status).toBe(200);
      const data = res.body.data;
      expect(Object.keys(data).sort()).toEqual(['branches', 'cities', 'countries', 'genders', 'nationalities', 'referral_sources', 'tags']);
      // Riyadh ×3 (one "riyadh ") before Jeddah ×2 before Abha ×1; Dammam is an inactive patient's, Tabuk another clinic's.
      expect(data.cities).toEqual(['Riyadh', 'Jeddah', 'Abha']);
      expect(data.countries).toEqual(['Saudi Arabia', 'Egypt']);
      expect(data.nationalities).toEqual(['EG', 'SA', 'JO']);
      expect(data.tags).toEqual(['bulk', 'elig', 'VIP', 'Ortho']);
      expect(data.genders).toEqual([...GENDERS]);
      expect(data.referral_sources).toEqual([...REFERRAL_SOURCES]);
      expect(data.branches).toEqual(
        expect.arrayContaining([
          { id: ctx.branchId, name: 'Main', name_ar: null },
          { id: branchB, name: 'North', name_ar: 'الشمال' },
        ])
      );
      expect(data.branches).toHaveLength(2);
    });

    it('keeps the most frequent values when there are more than the limit', async () => {
      const restore = jest.replaceProperty(SEGMENT_LIMITS, 'OPTIONS_LIMIT', 2);
      try {
        const res = await options(admin);
        expect(res.status).toBe(200);
        expect(res.body.data.cities).toEqual(['Riyadh', 'Jeddah']);
        expect(res.body.data.tags).toEqual(['bulk', 'elig']);
      } finally {
        restore.restore();
      }
    });
  });

  describe('permissions (§20 Segmentation Read)', () => {
    it.each(['receptionist', 'doctor', 'assistant', 'accountant'] as const)('refuses the %s (403)', async (slug) => {
      expect((await preview(others[slug], { conditions: [] })).status).toBe(403);
      expect((await options(others[slug])).status).toBe(403);
    });

    it('allows the owner and the admin', async () => {
      expect((await preview(admin, { conditions: [] })).status).toBe(200);
      expect((await options(owner)).status).toBe(200);
    });
  });
});
