import request from 'supertest';
import { randomUUID } from 'crypto';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { expectNoAudit, startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { parseDate } from '../../src/shared/time';
import { coverageFailures, coverageStatus, normaliseCoverage, EXPIRING_WITHIN_DAYS, type CoverageInput } from '../../src/shared/coverage';
import type { AlertItem } from '../../src/modules/user/user.alerts';
import { createAppointment, dayFromToday, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

/**
 * 021 US19 (FR-118, FR-119, FR-121; MVP v1.16 §7 rule 13, research R34): a patient's file type and coverage. At most
 * one current coverage; recording a new one ends the current one (`valid_to` today) in the same transaction and keeps
 * it as history. Discount needs its percentage, insurance an active company of the organisation and the card expiry,
 * percentages are 0–100. The expiry status is worked out, never stored: expired once the expiry date is past,
 * expiring within 30 days. Read with Patients Read, recorded with Patients Update, every save audited.
 */
describe('coverage rules (shared/coverage.ts)', () => {
  it.each([
    ['no card (cash, discount)', null, '2026-10-02', 'valid'],
    ['expired yesterday', '2026-10-01', '2026-10-02', 'expired'],
    ['expires today (not past yet)', '2026-10-02', '2026-10-02', 'expiring'],
    ['expires in 30 days', '2026-11-01', '2026-10-02', 'expiring'],
    ['expires in 31 days', '2026-11-02', '2026-10-02', 'valid'],
    ['30 days across a month end and a leap day', '2028-03-29', '2028-02-28', 'expiring'],
    ['long expired', '2020-01-31', '2026-10-02', 'expired'],
  ])('%s → %s', (_label, expiry, day, status) => {
    expect(EXPIRING_WITHIN_DAYS).toBe(30);
    expect(coverageStatus(expiry, day)).toBe(status);
  });

  it('names the failing field of each rule', () => {
    expect(coverageFailures({ file_type: 'cash' })).toEqual([]);
    expect(coverageFailures({ file_type: 'discount' })).toEqual([{ field: 'discount_pct', key: 'coverage.discount_required' }]);
    expect(coverageFailures({ file_type: 'discount', discount_pct: 0 })).toEqual([]);
    expect(coverageFailures({ file_type: 'discount', discount_pct: 100.5 })).toEqual([{ field: 'discount_pct', key: 'coverage.pct_range' }]);
    expect(coverageFailures({ file_type: 'insurance', copay_pct: 120, medication_copay_pct: -1 })).toEqual([
      { field: 'insurance_company_id', key: 'coverage.company_required' },
      { field: 'card_expiry', key: 'coverage.expiry_required' },
      { field: 'copay_pct', key: 'coverage.pct_range' },
      { field: 'medication_copay_pct', key: 'coverage.pct_range' },
    ]);
    expect(coverageFailures({ file_type: 'insurance', insurance_company_id: randomUUID(), card_expiry: '2027-01-31', copay_pct: 100, medication_copay_pct: 0 })).toEqual([]);
  });

  it('keeps only the fields of the file type', () => {
    const input: CoverageInput = {
      file_type: 'discount', discount_pct: 15, insurance_company_id: randomUUID(), insurance_class: 'A', card_expiry: '2027-01-31', copay_pct: 20,
    };
    expect(normaliseCoverage(input)).toEqual({
      file_type: 'discount', discount_pct: 15, insurance_company_id: null, insurance_class: null, policy_number: null, policy_name: null,
      member_number: null, card_expiry: null, copay_pct: null, medication_copay_pct: null,
    });
    expect(normaliseCoverage({ file_type: 'cash', discount_pct: 15 })).toMatchObject({ file_type: 'cash', discount_pct: null });
    expect(normaliseCoverage({ file_type: 'insurance', discount_pct: 15, insurance_class: '  Gold ', policy_name: '' })).toMatchObject({
      discount_pct: null, insurance_class: 'Gold', policy_name: null,
    });
  });
});

describe('patient coverage API', () => {
  let ctx: CycleContext;
  let assistantToken: string;
  const companies = {} as Record<'gulf' | 'nile' | 'closed' | 'foreign', string>;

  const current = (token: string, id = ctx.patientId) => request(app).get(`/api/v1/patients/${id}/coverage`).set(bearer(token));
  const history = (token: string, id = ctx.patientId) => request(app).get(`/api/v1/patients/${id}/coverages`).set(bearer(token));
  const save = (token: string, body: Record<string, unknown>, id = ctx.patientId) =>
    request(app).put(`/api/v1/patients/${id}/coverage`).set(bearer(token)).send(body);

  const insurance = (over: Record<string, unknown> = {}) => ({
    file_type: 'insurance', insurance_company_id: companies.gulf, insurance_class: 'Gold', policy_number: 'POL-778', policy_name: 'Aramco staff',
    member_number: 'M-55012', card_expiry: dayFromToday(200), copay_pct: 20, medication_copay_pct: 10,
    // 037 (MVP v1.33 §7 rule 13): an insurance file carries the patient's ID number and type.
    national_id: '1000000099', national_id_type: 'national_id',
    ...over,
  });

  let patientSeq = 0;
  const newPatient = async (label: string, names: { first_name_ar?: string; last_name_ar?: string } = {}) => {
    patientSeq += 1;
    return (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-COV-${label}`, first_name: label, last_name: 'Patient', phone: `+96650000${String(8100 + patientSeq)}`, ...names },
      })
    ).id;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistantToken = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    const company = (name: string, name_ar: string | null, is_active = true, organization_id = ctx.organizationId) =>
      prisma.insuranceCompany.create({ data: { organization_id, name, name_ar, is_active } }).then((c) => c.id);
    companies.gulf = await company('Gulf Health', 'الخليج الصحية');
    companies.nile = await company('Nile Care', null);
    companies.closed = await company('Closed Mutual', 'التعاونية المغلقة', false);
    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other Clinic', email: 'other@test.clinic', phone: '+966500000077' } });
    companies.foreign = await company('Gulf Health', null, true, other.id);
  });
  afterAll(disconnectDb);

  it('answers null for a patient without a coverage — the file is cash (FR-118)', async () => {
    const res = await current(ctx.receptionist.token, ctx.otherPatientId);
    expect(res.status).toBe(200);
    expect(res.body.data).toBeNull();
    const list = await history(ctx.receptionist.token, ctx.otherPatientId);
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual({ items: [] });
  });

  it('records an insurance coverage: one current row, valid from today, recorded by the caller, with its status', async () => {
    const res = await save(ctx.receptionist.token, insurance());
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(msg('messages.coverage_saved'));
    expect(res.body.data).toEqual({
      id: expect.any(String),
      patient_id: ctx.patientId,
      file_type: 'insurance',
      discount_pct: null,
      insurance_company: { id: companies.gulf, name: 'Gulf Health', name_ar: 'الخليج الصحية', is_active: true },
      insurance_class: 'Gold',
      policy_number: 'POL-778',
      policy_name: 'Aramco staff',
      member_number: 'M-55012',
      card_expiry: dayFromToday(200),
      copay_pct: 20,
      medication_copay_pct: 10,
      is_current: true,
      valid_from: today(),
      valid_to: null,
      recorded_by: { id: ctx.receptionist.id, name: 'receptionist User', name_ar: null },
      status: 'valid',
      created_at: expect.any(String),
    });
    expect(await prisma.patientCoverage.count({ where: { patient_id: ctx.patientId, is_current: true } })).toBe(1);

    const read = await current(ctx.doctor.token);
    expect(read.status).toBe(200);
    expect(read.body.data).toMatchObject({ id: res.body.data.id, file_type: 'insurance', status: 'valid' });
  });

  it('a change closes the current coverage (valid_to today) and keeps it as history, newest first (FR-119)', async () => {
    const before = (await current(ctx.receptionist.token)).body.data;
    const res = await save(ctx.ownerToken, { file_type: 'discount', discount_pct: 12.5 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ file_type: 'discount', discount_pct: 12.5, insurance_company: null, card_expiry: null, is_current: true, status: 'valid' });

    const rows = (await history(ctx.accountant.token)).body.data.items as Record<string, unknown>[];
    expect(rows.map((r) => [r.file_type, r.is_current, r.valid_from, r.valid_to])).toEqual([
      ['discount', true, today(), null],
      ['insurance', false, today(), today()],
    ]);
    expect(rows[1]).toMatchObject({ id: before.id, recorded_by: { id: ctx.receptionist.id }, insurance_company: { name: 'Gulf Health' } });
    expect(rows[0]).toMatchObject({ recorded_by: { id: ctx.userId, name: 'Admin User' } });
    expect(await prisma.patientCoverage.count({ where: { patient_id: ctx.patientId, is_current: true } })).toBe(1);
  });

  it('keeps one current coverage when two saves race (one transaction each, patient-level lock)', async () => {
    const [a, b] = await Promise.all([save(ctx.receptionist.token, { file_type: 'cash' }), save(ctx.ownerToken, insurance({ insurance_company_id: companies.nile }))]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await prisma.patientCoverage.count({ where: { patient_id: ctx.patientId, is_current: true } })).toBe(1);
    const rows = (await history(ctx.ownerToken)).body.data.items as { is_current: boolean; valid_to: string | null }[];
    expect(rows).toHaveLength(4);
    expect(rows[0].is_current).toBe(true);
    expect(rows.slice(1).every((r) => !r.is_current && r.valid_to === today())).toBe(true);
  });

  it('refuses a coverage that breaks the rules of its file type — 422 per field, nothing stored', async () => {
    const count = await prisma.patientCoverage.count();

    const discount = await save(ctx.receptionist.token, { file_type: 'discount' });
    expect(discount.status).toBe(422);
    expect(discount.body.message).toBe(msg('coverage.discount_required'));
    expect(discount.body.error).toEqual([{ field: 'discount_pct', message: msg('coverage.discount_required') }]);

    const incomplete = await save(ctx.receptionist.token, { file_type: 'insurance', insurance_class: 'Gold' });
    expect(incomplete.status).toBe(422);
    expect(incomplete.body.error).toEqual([
      { field: 'insurance_company_id', message: msg('coverage.company_required') },
      { field: 'card_expiry', message: msg('coverage.expiry_required') },
    ]);

    // Acceptance scenario 2: a co-pay of 120 % is refused.
    const copay = await save(ctx.receptionist.token, insurance({ copay_pct: 120 }));
    expect(copay.status).toBe(422);
    expect(copay.body.error).toEqual([{ field: 'copay_pct', message: msg('coverage.pct_range') }]);
    expect((await save(ctx.receptionist.token, { file_type: 'discount', discount_pct: -5 })).status).toBe(422);

    expect(await prisma.patientCoverage.count()).toBe(count);
  });

  it('refuses malformed values with the usual 400 envelope', async () => {
    for (const body of [
      {},
      { file_type: 'gold' },
      { file_type: 'discount', discount_pct: 'ten' },
      insurance({ card_expiry: 'next year' }),
      insurance({ card_expiry: '2027-02-30' }),
      insurance({ insurance_company_id: 'gulf' }),
      insurance({ policy_name: 'x'.repeat(121) }),
      insurance({ insurance_class: 'x'.repeat(51) }),
    ]) {
      const res = await save(ctx.receptionist.token, body);
      expect([JSON.stringify(body), res.status]).toEqual([JSON.stringify(body), 400]);
    }
  });

  it('stores only the fields of the file type', async () => {
    const res = await save(ctx.receptionist.token, { file_type: 'cash', discount_pct: 30, insurance_company_id: companies.gulf, card_expiry: dayFromToday(10) });
    expect(res.status).toBe(200);
    const row = await prisma.patientCoverage.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(row).toMatchObject({ file_type: 'cash', discount_pct: null, insurance_company_id: null, card_expiry: null });
  });

  it('offers no deactivated company: refused with coverage.company_inactive; unknown or foreign ones too', async () => {
    const closed = await save(ctx.receptionist.token, insurance({ insurance_company_id: companies.closed }));
    expect(closed.status).toBe(422);
    expect(closed.body.error).toEqual([{ field: 'insurance_company_id', message: msg('coverage.company_inactive') }]);

    for (const id of [companies.foreign, randomUUID()]) {
      const res = await save(ctx.receptionist.token, insurance({ insurance_company_id: id }));
      expect(res.status).toBe(422);
      expect(res.body.error).toEqual([{ field: 'insurance_company_id', message: msg('coverage.company_unknown') }]);
    }
  });

  it('existing coverages keep showing a company after it is deactivated (acceptance scenario 4)', async () => {
    const patientId = await newPatient('Deactivated');
    const saved = await save(ctx.receptionist.token, insurance({ insurance_company_id: companies.nile }), patientId);
    expect(saved.status).toBe(200);
    await prisma.insuranceCompany.update({ where: { id: companies.nile }, data: { is_active: false } });
    try {
      const read = await current(ctx.receptionist.token, patientId);
      expect(read.body.data.insurance_company).toEqual({ id: companies.nile, name: 'Nile Care', name_ar: null, is_active: false });
      expect((await history(ctx.receptionist.token, patientId)).body.data.items[0].insurance_company.name).toBe('Nile Care');
    } finally {
      await prisma.insuranceCompany.update({ where: { id: companies.nile }, data: { is_active: true } });
    }
  });

  it('works out the expiry status: expired once the date is past (shown red), expiring within 30 days (FR-121)', async () => {
    const patientId = await newPatient('Expiry');
    const expired = await save(ctx.receptionist.token, insurance({ card_expiry: dayFromToday(-1) }), patientId);
    expect(expired.status).toBe(200);
    expect(expired.body.data).toMatchObject({ card_expiry: dayFromToday(-1), status: 'expired' });

    const expiring = await save(ctx.receptionist.token, insurance({ card_expiry: dayFromToday(10) }), patientId);
    expect(expiring.body.data.status).toBe('expiring');
    const rows = (await history(ctx.receptionist.token, patientId)).body.data.items as { status: string }[];
    expect(rows.map((r) => r.status)).toEqual(['expiring', 'expired']);
    // Never stored.
    expect(Object.keys(await prisma.patientCoverage.findUniqueOrThrow({ where: { id: expiring.body.data.id } }))).not.toContain('status');
  });

  it('reads with Patients Read and records with Patients Update (§20)', async () => {
    for (const token of [ctx.doctor.token, assistantToken, ctx.accountant.token, ctx.receptionist.token]) {
      expect((await current(token)).status).toBe(200);
      expect((await history(token)).status).toBe(200);
    }
    // The default role matrix grants Patients Update to Doctors and Receptionists, but not Assistants or Accountants.
    expect((await save(ctx.doctor.token, { file_type: 'cash' })).status).toBe(200);
    expect((await save(ctx.receptionist.token, { file_type: 'cash' })).status).toBe(200);
    for (const token of [assistantToken, ctx.accountant.token]) {
      expect((await save(token, { file_type: 'cash' })).status).toBe(403);
    }
  });

  it('answers 404 for a patient of another organisation or an unknown one', async () => {
    const other = await prisma.organization.findFirstOrThrow({ where: { name: 'Other Clinic' } });
    const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTH' } });
    const foreign = await prisma.patient.create({ data: { branch_id: branch.id, patient_number: 'P-FOREIGN', first_name: 'F', last_name: 'P', phone: '+966500008999' } });
    for (const id of [foreign.id, randomUUID()]) {
      expect((await current(ctx.ownerToken, id)).status).toBe(404);
      expect((await history(ctx.ownerToken, id)).status).toBe(404);
      expect((await save(ctx.ownerToken, { file_type: 'cash' }, id)).status).toBe(404);
    }
  });

  it('audits a change: create of the new coverage, update of the one it replaced — never an update of the patient', async () => {
    const patientId = await newPatient('Audit');
    // 037: the ID is already on file, so the request's copy changes nothing on the patient (saving a new one is id-type.test.ts).
    await prisma.patient.update({ where: { id: patientId }, data: { national_id: '1000000099', national_id_type: 'national_id' } });
    const first = await save(ctx.receptionist.token, insurance({ card_expiry: '2027-06-30' }), patientId);
    const created = await waitForAudit({ action: 'create', entity_type: 'patient_coverage', entity_id: first.body.data.id });
    expect(created.user_id).toBe(ctx.receptionist.id);
    expect(created.changes).toEqual({
      file_type: { before: null, after: 'insurance' },
      insurance_company_id: { before: null, after: companies.gulf },
      insurance_class: { before: null, after: 'Gold' },
      policy_number: { before: null, after: 'POL-778' },
      policy_name: { before: null, after: 'Aramco staff' },
      member_number: { before: null, after: 'M-55012' },
      card_expiry: { before: null, after: '2027-06-30' },
      copay_pct: { before: null, after: 20 },
      medication_copay_pct: { before: null, after: 10 },
      valid_from: { before: null, after: today() },
    });

    const second = await save(ctx.ownerToken, { file_type: 'cash' }, patientId);
    await waitForAudit({ action: 'create', entity_type: 'patient_coverage', entity_id: second.body.data.id });
    const closed = await waitForAudit({ action: 'update', entity_type: 'patient_coverage', entity_id: first.body.data.id });
    expect(closed.user_id).toBe(ctx.userId);
    expect(closed.changes).toEqual({ is_current: { before: true, after: false }, valid_to: { before: null, after: today() } });

    expect(await expectNoAudit({ entity_type: 'patient', entity_id: patientId })).toBe(0);
  });

  it("puts the current coverage in the hub summary (key `coverage`, null = cash) for every patient reader", async () => {
    const patientId = await newPatient('Summary');
    await save(ctx.receptionist.token, insurance({ card_expiry: dayFromToday(5) }), patientId);
    for (const token of [ctx.receptionist.token, ctx.doctor.token, ctx.accountant.token]) {
      const res = await request(app).get(`/api/v1/patients/${patientId}/summary`).set(bearer(token));
      expect(res.status).toBe(200);
      expect(res.body.data.coverage).toMatchObject({ file_type: 'insurance', insurance_company: { name: 'Gulf Health' }, card_expiry: dayFromToday(5), status: 'expiring' });
    }
    const cash = await request(app).get(`/api/v1/patients/${ctx.otherPatientId}/summary`).set(bearer(ctx.receptionist.token));
    expect(cash.body.data).toHaveProperty('coverage', null);
  });

  it("gives each Today board card the patient's file type, company and expiry status", async () => {
    const patientId = await newPatient('Board', { first_name_ar: 'لوح' });
    await save(ctx.receptionist.token, insurance({ card_expiry: dayFromToday(-3) }), patientId);
    const insured = await createAppointment(ctx, { patientId, startTime: '15:00' });
    const cash = await createAppointment(ctx, { patientId: ctx.otherPatientId, startTime: '15:30' });

    const res = await request(app).get('/api/v1/appointments/today').set(bearer(ctx.receptionist.token));
    expect(res.status).toBe(200);
    const cards = res.body.data.cards as { appointment: { id: string }; coverage: unknown }[];
    expect(cards.find((c) => c.appointment.id === insured.id)?.coverage).toEqual({
      file_type: 'insurance', company: { id: companies.gulf, name: 'Gulf Health', name_ar: 'الخليج الصحية' }, status: 'expired',
    });
    expect(cards.find((c) => c.appointment.id === cash.id)?.coverage).toBeNull();
  });

  describe('bell alerts (MVP v1.16 §6 rule 12)', () => {
    const ids = {} as Record<string, string>;
    const coverageAlerts = async (token: string) => {
      const res = await request(app).get('/api/v1/users/me/alerts').set(bearer(token));
      expect(res.status).toBe(200);
      const watched = new Set(Object.values(ids));
      return (res.body.data.items as AlertItem[]).filter((i) => i.kind.startsWith('coverage_') && watched.has(String(i.params.patient_id)));
    };

    beforeAll(async () => {
      const insured = async (label: string, expiry: string, booking: { date?: string; providerId?: string; status?: 'scheduled' | 'cancelled' } | null) => {
        const id = await newPatient(`Bell${label}`, label === 'Expired' ? { first_name_ar: 'منتهية', last_name_ar: 'التأمين' } : {});
        const res = await save(ctx.receptionist.token, insurance({ card_expiry: expiry }), id);
        if (res.status !== 200) throw new Error(JSON.stringify(res.body));
        if (booking) await createAppointment(ctx, { patientId: id, date: booking.date ?? today(), providerId: booking.providerId, status: booking.status, startTime: '16:00' });
        ids[label] = id;
      };
      await insured('Expired', dayFromToday(-1), { date: dayFromToday(3), providerId: ctx.otherDoctor.id });
      await insured('Expiring', dayFromToday(10), { date: today() });
      await insured('LateBooking', dayFromToday(10), { date: dayFromToday(8) });
      await insured('NotBooked', dayFromToday(2), null);
      await insured('Valid', dayFromToday(60), { date: dayFromToday(1) });
      await insured('Cancelled', dayFromToday(2), { date: dayFromToday(1), status: 'cancelled' });
    });

    it('lists expired and expiring cards of patients booked in the next 7 days, expired first, each linking to the coverage', async () => {
      const items = await coverageAlerts(ctx.receptionist.token);
      expect(items).toEqual([
        {
          kind: 'coverage_expired', severity: 'danger', title_key: 'alerts.coverage_expired', link: `/patients/${ids.Expired}?coverage=1`,
          params: { name: 'BellExpired Patient', name_ar: 'منتهية التأمين', date: dayFromToday(-1), company: 'Gulf Health', company_ar: 'الخليج الصحية', patient_id: ids.Expired },
        },
        {
          kind: 'coverage_expiring', severity: 'warning', title_key: 'alerts.coverage_expiring', link: `/patients/${ids.Expiring}?coverage=1`,
          params: { name: 'BellExpiring Patient', name_ar: null, date: dayFromToday(10), company: 'Gulf Health', company_ar: 'الخليج الصحية', patient_id: ids.Expiring },
        },
      ]);
    });

    it('needs Patients Read; a reader of own appointments sees the patients booked with them', async () => {
      // The accountant reads patients but no appointments: the organisation's list.
      expect((await coverageAlerts(ctx.accountant.token)).map((i) => i.params.patient_id)).toEqual([ids.Expired, ids.Expiring]);
      // The doctor's own appointments only (§20 note a).
      expect((await coverageAlerts(ctx.doctor.token)).map((i) => i.params.patient_id)).toEqual([ids.Expiring]);
      expect((await coverageAlerts(ctx.otherDoctor.token)).map((i) => i.params.patient_id)).toEqual([ids.Expired]);
    });

    it('drops a patient once the coverage is changed', async () => {
      await save(ctx.receptionist.token, { file_type: 'cash' }, ids.Expiring);
      expect((await coverageAlerts(ctx.receptionist.token)).map((i) => i.params.patient_id)).toEqual([ids.Expired]);
    });
  });

  it("stores valid_from / valid_to as the organisation's calendar day (dates, not timestamps)", async () => {
    const row = await prisma.patientCoverage.findFirstOrThrow({ where: { patient_id: ctx.patientId, is_current: true } });
    expect(row.valid_from.toISOString()).toBe(parseDate(today()).toISOString());
  });
});
