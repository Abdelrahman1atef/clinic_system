import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext, inOrg } from '../setup/auth';
import { validateFilter, type SegmentCondition, type SegmentLogic } from '../../src/shared/segment-filters';
import { addDays, parseDate } from '../../src/shared/time';
import * as realSegmentService from '../../src/modules/segment/segment.service';

/**
 * 024 T013 (MVP v1.19 §14 *Segmentation Amendment* rules 7–8, research R3; spec US1, D1–D3): the filter engine, service
 * level, at a fixed moment in the organisation's time zone (Asia/Riyadh, UTC+3). Every field × operator against seeded
 * patients whose expected matches are worked out by hand below; AND / OR; no conditions; inactive, deceased and another
 * organisation's patients never match (§21 #1); values shaped like SQL or LIKE patterns are compared literally.
 */

/** 2026-10-08 12:00 in Riyadh. */
const NOW = new Date('2026-10-08T09:00:00.000Z');
const TODAY = '2026-10-08';

let ctx: SeededContext;
// 028: the suite runs as clinic_app - this module is called outside a request, so it runs as the seeded organisation.
const segmentService = inOrg(() => ctx.organizationId, realSegmentService);
let branchB: string;
let counter = 0;

type PatientData = Partial<{
  first_name: string;
  gender: 'male' | 'female' | 'other';
  date_of_birth: string | null;
  city: string | null;
  country: string | null;
  nationality: string | null;
  preferred_language: string;
  referral_source: 'walk_in' | 'social_media' | 'referral' | 'insurance' | 'advertising' | 'other' | null;
  tags: string[];
  registration_date: string;
  last_visit_date: string | null;
  status: 'active' | 'inactive' | 'deceased';
  branch_id: string;
}>;

const createPatient = async (number: string, data: PatientData = {}) => {
  counter += 1;
  const { date_of_birth = '1980-01-01', registration_date = '2024-01-01T09:00:00.000Z', last_visit_date = null, ...rest } = data;
  return prisma.patient.create({
    data: {
      branch_id: ctx.branchId,
      patient_number: number,
      first_name: number,
      last_name: 'Patient',
      phone: `+9665000${String(10_000 + counter).slice(-5)}`,
      gender: 'male',
      ...rest,
      date_of_birth: date_of_birth ? parseDate(date_of_birth) : null,
      registration_date: new Date(registration_date),
      last_visit_date: last_visit_date ? parseDate(last_visit_date) : null,
    },
  });
};

const ids = {} as Record<string, string>;

const encounter = (patientId: string, status: 'completed' | 'cancelled' | 'in_progress', date = '2026-01-10') => {
  counter += 1;
  return prisma.encounter.create({
    data: {
      branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, created_by: ctx.userId,
      encounter_number: `ENC-SEG-${counter}`, encounter_date: parseDate(date), status,
    },
  });
};

const invoice = (patientId: string, status: 'draft' | 'issued' | 'partially_paid' | 'overdue' | 'paid' | 'cancelled', patient_balance: number) =>
  prisma.invoice.create({
    data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patientId, invoice_date: parseDate('2026-09-01'),
      created_by: ctx.userId, status, patient_balance, balance: patient_balance,
    },
  });

const appointment = (patientId: string, date: string, start: string, status: 'scheduled' | 'confirmed' | 'cancelled') => {
  counter += 1;
  return prisma.appointment.create({
    data: {
      branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: `APT-SEG-${counter}`,
      date: parseDate(date), start_time: start, end_time: start.replace(/:00$/, ':30'), duration: 30, status,
    },
  });
};

const plan = (patientId: string, status: 'draft' | 'presented' | 'accepted' | 'in_progress' | 'completed' | 'cancelled') => {
  counter += 1;
  return prisma.treatmentPlan.create({
    data: { branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, plan_number: `TP-SEG-${counter}`, title: 'Plan', status },
  });
};

const consent = (patientId: string, marketing_opt_in: boolean) =>
  prisma.marketingConsent.create({ data: { patient_id: patientId, marketing_opt_in } });

/** The matching patients' numbers, sorted — the filter normalised first, as the API does. */
const match = async (conditions: unknown[], logic: SegmentLogic | string = 'AND', now: Date = NOW, organizationId = () => ctx.organizationId) => {
  const result = validateFilter({ logic, conditions });
  if (!result.ok) throw new Error(`invalid filter in the test: ${JSON.stringify(result.errors)}`);
  const evaluated = await segmentService.evaluate(organizationId(), result.filter, now, { skip: 0, take: 100 });
  const numbers = evaluated.items.map((p) => p.patient_number);
  expect(evaluated.count).toBe(numbers.length);
  return numbers;
};

const c = (field: string, operator: string, value: unknown) => ({ field, operator, value }) as unknown as SegmentCondition;

describe('segment filter evaluation (rules 7–8)', () => {
  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    branchB = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NORTH' } })).id;

    ids.P01 = (await createPatient('P01', {
      gender: 'female', date_of_birth: '1990-10-08', city: 'Riyadh', country: 'Saudi Arabia', nationality: 'SA', referral_source: 'social_media',
      tags: ['VIP'], registration_date: '2020-01-15T09:00:00.000Z', last_visit_date: '2026-02-15',
    })).id;
    ids.P02 = (await createPatient('P02', {
      gender: 'male', date_of_birth: '1990-10-09', city: ' riyadh ', country: 'saudi arabia', nationality: 'EG', preferred_language: 'en',
      referral_source: 'walk_in', tags: ['vip ', 'Ortho'], registration_date: '2026-10-01T22:00:00.000Z',
    })).id;
    ids.P03 = (await createPatient('P03', {
      gender: 'female', date_of_birth: null, city: 'Jeddah', tags: [], registration_date: '2025-01-01T09:00:00.000Z', last_visit_date: '2026-09-30',
    })).id;
    ids.P04 = (await createPatient('P04', {
      gender: 'other', date_of_birth: '2000-02-29', city: null, tags: ['%'], branch_id: branchB, registration_date: '2026-04-10T09:00:00.000Z',
      last_visit_date: '2026-04-10',
    })).id;
    ids.P05 = (await createPatient('P05', {
      gender: 'male', date_of_birth: '1960-05-20', city: "'; DROP TABLE patients; --", tags: ['_'], registration_date: '2026-09-08T09:00:00.000Z',
    })).id;
    ids.P09 = (await createPatient('P09', {
      gender: 'female', date_of_birth: '1985-03-03', city: 'RIYADH', country: 'Egypt', tags: ['Vip'], registration_date: '2026-09-09T09:00:00.000Z',
      last_visit_date: '2026-10-01',
    })).id;
    ids.P10 = (await createPatient('P10', {
      gender: 'male', date_of_birth: '1975-12-31', city: '%', tags: ['VIPS'], registration_date: '2026-10-08T05:00:00.000Z', last_visit_date: '2026-03-01',
    })).id;
    // Would match nearly everything — never counted (§21 Segmentation #1, another organisation).
    const lookalike = { gender: 'female' as const, date_of_birth: '1990-10-08', city: 'Riyadh', tags: ['VIP'], referral_source: 'social_media' as const };
    ids.P06 = (await createPatient('P06', { ...lookalike, status: 'inactive' })).id;
    ids.P07 = (await createPatient('P07', { ...lookalike, status: 'deceased' })).id;
    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other Clinic', email: 'other-seg@test.clinic', phone: '+966500000088' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTHER' } });
    ids.P08 = (await createPatient('P08', { ...lookalike, branch_id: otherBranch.id })).id;
    for (const p of ['P06', 'P07', 'P08']) await consent(ids[p], true);

    // Visits: completed ones count; cancelled and in-progress ones do not.
    for (const p of ['P01', 'P03', 'P04', 'P10']) await encounter(ids[p], 'completed');
    for (let i = 0; i < 3; i++) await encounter(ids.P09, 'completed');
    await encounter(ids.P09, 'cancelled');
    await encounter(ids.P09, 'in_progress');
    for (const p of ['P06', 'P07']) await encounter(ids[p], 'completed');

    // Money: open invoices' positive patient balances only.
    await invoice(ids.P04, 'issued', 250);
    await invoice(ids.P04, 'paid', 0);
    await invoice(ids.P04, 'cancelled', 100);
    await invoice(ids.P09, 'partially_paid', 120.5);
    await invoice(ids.P09, 'overdue', 30);
    await invoice(ids.P05, 'draft', 80);
    await invoice(ids.P10, 'issued', -20);

    // Marketing consent: a record saying yes, a record saying no, and no record (the default — no).
    await consent(ids.P01, true);
    await consent(ids.P09, true);
    await consent(ids.P03, false);

    // Appointments: from now on (12:00 local), scheduled or confirmed.
    await appointment(ids.P04, TODAY, '13:00', 'scheduled');
    await appointment(ids.P05, TODAY, '10:00', 'scheduled');
    await appointment(ids.P05, addDays(TODAY, 1), '10:00', 'cancelled');
    await appointment(ids.P09, addDays(TODAY, 3), '09:00', 'confirmed');
    await appointment(ids.P10, addDays(TODAY, -1), '09:00', 'scheduled');

    // Treatment plans: presented, accepted or in progress are open.
    await plan(ids.P01, 'in_progress');
    await plan(ids.P05, 'presented');
    await plan(ids.P10, 'accepted');
    await plan(ids.P09, 'draft');
    await plan(ids.P09, 'completed');
    await plan(ids.P03, 'cancelled');
  });
  afterAll(disconnectDb);

  const ACTIVE = ['P01', 'P02', 'P03', 'P04', 'P05', 'P09', 'P10'];

  it('matches every active patient of the organisation with no condition, ordered by patient number (rule 7)', async () => {
    expect(await match([])).toEqual(ACTIVE);
    expect(await match([], 'OR')).toEqual(ACTIVE);
  });

  it('never counts inactive or deceased patients, nor another organisation’s (§21 Segmentation #1)', async () => {
    expect(await match([c('gender', 'eq', 'female')])).toEqual(['P01', 'P03', 'P09']);
    expect(await match([c('marketing_opt_in', 'eq', true)])).toEqual(['P01', 'P09']);
  });

  it('gender', async () => {
    expect(await match([c('gender', 'eq', 'other')])).toEqual(['P04']);
  });

  it('age: full years on the organisation’s local date — a birthday today counts (rule 7)', async () => {
    expect(await match([c('age', 'eq', 36)])).toEqual(['P01']);
    expect(await match([c('age', 'gt', 36)])).toEqual(['P05', 'P09', 'P10']);
    expect(await match([c('age', 'lt', 36)])).toEqual(['P02', 'P04']);
    expect(await match([c('age', 'gte', 36)])).toEqual(['P01', 'P05', 'P09', 'P10']);
    expect(await match([c('age', 'lte', 35)])).toEqual(['P02', 'P04']);
    expect(await match([c('age', 'between', [35, 41])])).toEqual(['P01', 'P02', 'P09']);
  });

  it('age uses the local date, not the UTC one (01:30 in Riyadh is still yesterday in UTC)', async () => {
    const earlyMorning = new Date('2026-10-07T22:30:00.000Z');
    expect(await match([c('age', 'eq', 36)], 'AND', earlyMorning)).toEqual(['P01']);
    expect(await match([c('age', 'eq', 35)], 'AND', earlyMorning)).toEqual(['P02']);
  });

  it('a 29 February birthday: 26 on 28 February 2027, 27 on 1 March; its birth month is February', async () => {
    expect(await match([c('age', 'eq', 26), c('birth_month', 'eq', 2)], 'AND', new Date('2027-02-28T09:00:00.000Z'))).toEqual(['P04']);
    expect(await match([c('age', 'eq', 27)], 'AND', new Date('2027-03-01T09:00:00.000Z'))).toEqual(['P04']);
  });

  it('a patient without a date of birth matches no age or birth-month condition (§21 Segmentation #2)', async () => {
    const all = ['eq', 'gt', 'lt', 'gte', 'lte'].map((op) => c('age', op, 0));
    expect(await match([...all, c('age', 'between', [0, 150])], 'OR')).not.toContain('P03');
    expect(await match([c('age', 'lt', 150)])).not.toContain('P03');
    expect(await match([c('birth_month', 'in', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])])).toEqual(['P01', 'P02', 'P04', 'P05', 'P09', 'P10']);
  });

  it('a patient without a city or country matches no eq / in condition, even one listing every known value; without tags, every "does not contain" (§21 Segmentation #2)', async () => {
    const everyCity = ['Riyadh', 'Jeddah', "'; DROP TABLE patients; --", '%'];
    expect(await match([c('city', 'in', everyCity)])).toEqual(['P01', 'P02', 'P03', 'P05', 'P09', 'P10']);
    for (const city of everyCity) expect(await match([c('city', 'eq', city)])).not.toContain('P04');
    // P04 has neither a city nor a country; with OR it is still reached through a condition it does meet.
    expect(await match([c('country', 'in', ['Saudi Arabia', 'Egypt'])])).not.toContain('P04');
    expect(await match([c('city', 'in', everyCity), c('gender', 'eq', 'other')], 'OR')).toContain('P04');
    for (const tag of ['VIP', 'Ortho', '%', '_', 'anything']) expect(await match([c('tags', 'not_contains', tag)])).toContain('P03');
  });

  it('birth month', async () => {
    expect(await match([c('birth_month', 'eq', 10)])).toEqual(['P01', 'P02']);
    expect(await match([c('birth_month', 'in', [2, 3])])).toEqual(['P04', 'P09']);
  });

  it('city and country ignore capitals and surrounding spaces; a patient without a city matches no city condition', async () => {
    expect(await match([c('city', 'eq', 'riyadh')])).toEqual(['P01', 'P02', 'P09']);
    expect(await match([c('city', 'in', ['Jeddah', 'RIYADH'])])).toEqual(['P01', 'P02', 'P03', 'P09']);
    expect(await match([c('country', 'eq', 'Saudi Arabia')])).toEqual(['P01', 'P02']);
    expect(await match([c('country', 'in', ['egypt', ' saudi arabia '])])).toEqual(['P01', 'P02', 'P09']);
  });

  it('compares values shaped like SQL or LIKE patterns literally', async () => {
    expect(await match([c('city', 'eq', "'; DROP TABLE patients; --")])).toEqual(['P05']);
    expect(await match([c('city', 'eq', '%')])).toEqual(['P10']);
    expect(await match([c('city', 'eq', 'Riy%')])).toEqual([]);
    expect(await match([c('city', 'eq', 'R_yadh')])).toEqual([]);
    expect(await match([c('tags', 'contains', '%')])).toEqual(['P04']);
    expect(await match([c('tags', 'contains', '_')])).toEqual(['P05']);
    expect(await prisma.patient.count()).toBe(10);
  });

  it('nationality, preferred language, branch and referral source', async () => {
    expect(await match([c('nationality', 'eq', 'sa')])).toEqual(['P01']);
    expect(await match([c('nationality', 'in', ['EG', 'SA'])])).toEqual(['P01', 'P02']);
    expect(await match([c('preferred_language', 'eq', 'en')])).toEqual(['P02']);
    expect(await match([c('preferred_language', 'eq', 'ar')])).toEqual(['P01', 'P03', 'P04', 'P05', 'P09', 'P10']);
    expect(await match([c('branch_id', 'eq', branchB)])).toEqual(['P04']);
    expect(await match([c('branch_id', 'in', [ctx.branchId])])).toEqual(['P01', 'P02', 'P03', 'P05', 'P09', 'P10']);
    expect(await match([c('referral_source', 'eq', 'social_media')])).toEqual(['P01']);
    expect(await match([c('referral_source', 'in', ['walk_in', 'social_media'])])).toEqual(['P01', 'P02']);
  });

  it('tags: one whole tag, capitals and spaces ignored; "does not contain" matches a patient without tags', async () => {
    expect(await match([c('tags', 'contains', 'vip')])).toEqual(['P01', 'P02', 'P09']);
    expect(await match([c('tags', 'not_contains', 'VIP')])).toEqual(['P03', 'P04', 'P05', 'P10']);
  });

  it('registration date compares local days (22:00 UTC on 1 October is 2 October in Riyadh)', async () => {
    expect(await match([c('registration_date', 'gt', '2026-10-01')])).toEqual(['P02', 'P10']);
    expect(await match([c('registration_date', 'lt', '2025-01-01')])).toEqual(['P01']);
    expect(await match([c('registration_date', 'between', ['2025-01-01', '2026-04-10'])])).toEqual(['P03', 'P04']);
    // today − 30 = 2026-09-08: "more than 30 days ago" is before it, "within the last 30 days" on or after it.
    expect(await match([c('registration_date', 'more_than_days_ago', 30)])).toEqual(['P01', 'P03', 'P04']);
    expect(await match([c('registration_date', 'within_days', 30)])).toEqual(['P02', 'P05', 'P09', 'P10']);
  });

  it('last visit date: comparisons, empty / not empty, relative days', async () => {
    expect(await match([c('last_visit_date', 'is_null', true)])).toEqual(['P02', 'P05']);
    expect(await match([c('last_visit_date', 'is_null', false)])).toEqual(['P01', 'P03', 'P04', 'P09', 'P10']);
    expect(await match([c('last_visit_date', 'lt', '2026-03-01')])).toEqual(['P01']);
    expect(await match([c('last_visit_date', 'gt', '2026-09-30')])).toEqual(['P09']);
    expect(await match([c('last_visit_date', 'between', ['2026-03-01', '2026-04-10'])])).toEqual(['P04', 'P10']);
    // today − 180 = 2026-04-11.
    expect(addDays(TODAY, -180)).toBe('2026-04-11');
    expect(await match([c('last_visit_date', 'more_than_days_ago', 180)])).toEqual(['P01', 'P04', 'P10']);
    expect(await match([c('last_visit_date', 'within_days', 10)])).toEqual(['P03', 'P09']);
  });

  it('total visits counts completed visits only', async () => {
    expect(await match([c('total_visits', 'eq', 0)])).toEqual(['P02', 'P05']);
    expect(await match([c('total_visits', 'gt', 1)])).toEqual(['P09']);
    expect(await match([c('total_visits', 'eq', 3)])).toEqual(['P09']);
    expect(await match([c('total_visits', 'lt', 1)])).toEqual(['P02', 'P05']);
    expect(await match([c('total_visits', 'gte', 1)])).toEqual(['P01', 'P03', 'P04', 'P09', 'P10']);
    expect(await match([c('total_visits', 'lte', 1)])).toEqual(['P01', 'P02', 'P03', 'P04', 'P05', 'P10']);
  });

  it('outstanding balance = the positive patient balances of issued, partially paid and overdue invoices', async () => {
    expect(await match([c('outstanding_balance', 'gt', 200)])).toEqual(['P04']);
    expect(await match([c('outstanding_balance', 'gt', 0)])).toEqual(['P04', 'P09']);
    expect(await match([c('outstanding_balance', 'eq', 150.5)])).toEqual(['P09']);
    expect(await match([c('outstanding_balance', 'eq', 0)])).toEqual(['P01', 'P02', 'P03', 'P05', 'P10']);
    expect(await match([c('outstanding_balance', 'gte', 150.5)])).toEqual(['P04', 'P09']);
    expect(await match([c('outstanding_balance', 'lte', 150.5)])).toEqual(['P01', 'P02', 'P03', 'P05', 'P09', 'P10']);
    expect(await match([c('outstanding_balance', 'lt', 0.01)])).toEqual(['P01', 'P02', 'P03', 'P05', 'P10']);
  });

  it('marketing consent: a patient without a record has not agreed', async () => {
    expect(await match([c('marketing_opt_in', 'eq', false)])).toEqual(['P02', 'P03', 'P04', 'P05', 'P10']);
  });

  it('upcoming appointment: scheduled or confirmed from now on — later today counts, earlier today does not', async () => {
    expect(await match([c('has_upcoming_appointment', 'eq', true)])).toEqual(['P04', 'P09']);
    expect(await match([c('has_upcoming_appointment', 'eq', false)])).toEqual(['P01', 'P02', 'P03', 'P05', 'P10']);
    // At 14:00 local the 13:00 appointment has passed.
    expect(await match([c('has_upcoming_appointment', 'eq', true)], 'AND', new Date('2026-10-08T11:00:00.000Z'))).toEqual(['P09']);
  });

  it('open treatment plan: presented, accepted or in progress', async () => {
    expect(await match([c('has_open_treatment_plan', 'eq', true)])).toEqual(['P01', 'P05', 'P10']);
    expect(await match([c('has_open_treatment_plan', 'eq', false)])).toEqual(['P02', 'P03', 'P04', 'P09']);
  });

  it('joins the conditions with AND or OR', async () => {
    const conditions = [c('gender', 'eq', 'female'), c('tags', 'contains', 'vip')];
    expect(await match(conditions, 'AND')).toEqual(['P01', 'P09']);
    expect(await match(conditions, 'OR')).toEqual(['P01', 'P02', 'P03', 'P09']);
    // US1 *Independent Test*: female, over 30, last visit before 1 March 2026 — then any of them.
    const independent = [c('gender', 'eq', 'female'), c('age', 'gt', 30), c('last_visit_date', 'lt', '2026-03-01')];
    expect(await match(independent, 'AND')).toEqual(['P01']);
    expect(await match(independent, 'OR')).toEqual(['P01', 'P02', 'P03', 'P05', 'P09', 'P10']);
  });

  it('pages the matching patients by patient number while counting them all', async () => {
    const result = validateFilter({ conditions: [] });
    if (!result.ok) throw new Error('invalid');
    const page = await segmentService.evaluate(ctx.organizationId, result.filter, NOW, { skip: 2, take: 3 });
    expect(page.count).toBe(7);
    expect(page.items.map((p) => p.patient_number)).toEqual(['P03', 'P04', 'P05']);
  });
});
