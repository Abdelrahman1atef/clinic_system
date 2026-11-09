import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit, expectNoAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { addDays, parseDate } from '../../src/shared/time';
import { csvLimits } from '../../src/modules/report/report.constants';
import { seedCycleContext, today, type CycleContext } from '../cycle/fixtures';
import { BOM, billedVisit, billingWrites, fixClock, insertAppointments, localInstant, newPatient, readCsv, realClock } from './fixtures';

/**
 * 025 US7 (FR-035, FR-037, SC-007; MVP v1.20 §15 rule 15; contracts/endpoints.md CSV columns; research R8, R16; §21
 * Reporting #17): every report table downloads as a CSV file — UTF-8 with a byte-order mark, CRLF, the contract's
 * columns named in the request language, statuses / methods / sources as labels of that language, the totals and
 * reconciling rows, amounts as plain 2-decimal numbers (negative ones never formula-guarded), dates `YYYY-MM-DD`, a text
 * cell that could run as a formula neutralised with a leading `'`; the same scope and filters as the JSON answer; a list
 * of more than 10 000 rows refused (422 `reports.too_many_rows`); one `export` audit entry per download and none for a
 * JSON read.
 *
 * The day (the organisation's today, VAT 0): the doctor's visit invoice 100 paid 100 in cash and credited 20 (a credit due
 * of 20); a manual invoice of 300 to "=SUM(A1:A2) Danger" (registered today through social media, 3 no-shows in all) paid
 * 100 by card with 10 refunded (owes 210); a manual invoice of 50 to Sara Ali (Arabic name سارة علي), unpaid; an insurer
 * payment of 75. Appointments: the doctor's — the visit's (completed), no-show 09:00 (Danger) and scheduled 15:00; the
 * other doctor's no-show 09:30 (Sara) and cancelled 11:00.
 */
describe('report CSV files (format=csv)', () => {
  let ctx: CycleContext;
  let day: string;
  let period: string;
  const people = {} as Record<'danger' | 'sara' | 'visit', { id: string; patient_number: string; phone: string }>;

  const csv = (url: string, language: 'en' | 'ar' = 'en', token = ctx.ownerToken) => readCsv(app, token, url, language);
  const ok = async (url: string, language: 'en' | 'ar' = 'en', token = ctx.ownerToken) => {
    const file = await csv(url, language, token);
    expect(file.status).toBe(200);
    return file;
  };
  const header = (keys: string[], language: 'en' | 'ar' = 'en') => keys.map((key) => msg(key, language));
  const c = (key: string) => `reports.csv.${key}`;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    day = today();
    period = `from=${day}&to=${day}`;
    fixClock(day, '10:00');
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 0 } });
    await prisma.patient.updateMany({ where: { branch_id: ctx.branchId }, data: { registration_date: localInstant(addDays(day, -40), '09:00') } });

    const danger = await newPatient({ branchId: ctx.branchId, firstName: '=SUM(A1:A2)', lastName: 'Danger', registered: localInstant(day, '09:00'), referralSource: 'social_media', noShowCount: 3 });
    const sara = await prisma.patient.update({
      where: { id: (await newPatient({ branchId: ctx.branchId, firstName: 'Sara', lastName: 'Ali' })).id },
      data: { first_name_ar: 'سارة', last_name_ar: 'علي' },
    });
    const visit = await newPatient({ branchId: ctx.branchId, firstName: 'Visit', lastName: 'Patient' });
    people.danger = danger;
    people.sara = sara;
    people.visit = visit;

    const billing = billingWrites(app, ctx.ownerToken);
    const own = await billedVisit(app, ctx, { doctorToken: ctx.doctor.token, patientId: visit.id, procedure: { name: 'Filling', unit_price: '100.00' } });
    // The API dates a visit by the UTC day (009); between 00:00 and 03:00 Riyadh time that is yesterday — pin the
    // organisation's day so the suite does not depend on the hour it runs.
    await prisma.encounter.updateMany({ where: { branch_id: ctx.branchId }, data: { encounter_date: parseDate(day) } });
    await billing.pay(own.invoiceId, '100.00', 'cash');
    await billing.credit(own.invoiceId, { patient_amount: '20.00' });
    const crown = await billing.issued(danger.id, [{ description: 'Crown', unit_price: 300 }]);
    const card = await billing.pay(crown, '100.00', 'card');
    await billing.refund(card, '10.00');
    await billing.issued(sara.id, [{ description: 'Night guard', unit_price: 50 }]);
    const companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'CSV Insurer' } })).id;
    await billing.insurerPay(companyId, '75.00', day);

    const D = ctx.doctor.id;
    const O = ctx.otherDoctor.id;
    const other = (await newPatient({ branchId: ctx.branchId })).id;
    // The visit above already made its (completed) walk-in appointment of the day.
    await insertAppointments(ctx.userId, [
      { date: day, status: 'no_show', startTime: '09:00', providerId: D, patientId: danger.id, branchId: ctx.branchId },
      { date: day, status: 'scheduled', startTime: '15:00', providerId: D, patientId: other, branchId: ctx.branchId },
      { date: day, status: 'no_show', startTime: '09:30', providerId: O, patientId: sara.id, branchId: ctx.branchId },
      { date: day, status: 'cancelled', startTime: '11:00', providerId: O, patientId: other, branchId: ctx.branchId },
    ]);
  });
  afterAll(async () => {
    realClock();
    csvLimits.maxRows = 10_000;
    await disconnectDb();
  });

  it('sends a UTF-8 file with a byte-order mark, CRLF rows and a file name of the report, table and period', async () => {
    const file = await ok(`reports/revenue?${period}&format=csv`);
    expect(file.res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(file.res.headers['content-disposition']).toContain(`revenue-periods-${day}-${day}.csv`);
    expect(file.text.startsWith(BOM)).toBe(true);
    expect(file.text).toContain('\r\n');
    const byDoctor = await ok(`reports/revenue/by-doctor?${period}&format=csv`);
    expect(byDoctor.res.headers['content-disposition']).toContain(`revenue-by-doctor-rows-${day}-${day}.csv`);
  });

  describe('revenue', () => {
    const PERIOD_COLUMNS = ['period_start', 'period_end', 'billed', 'vat', 'credit_notes', 'net_billed', 'collected_patients', 'collected_insurers', 'collected', 'collection_ratio'].map(c);

    it('periods: a row per bucket and the total, amounts as plain numbers, the ratio in percent (the default table)', async () => {
      const { rows } = await ok(`reports/revenue?${period}&format=csv`);
      expect(rows[0]).toEqual(header(PERIOD_COLUMNS));
      expect(rows[1]).toEqual([day, day, '450.00', '0.00', '20.00', '430.00', '190.00', '75.00', '265.00', '61.63']);
      expect(rows[2]).toEqual([msg('reports.rows.total'), '', '450.00', '0.00', '20.00', '430.00', '190.00', '75.00', '265.00', '61.63']);
      expect(rows).toHaveLength(3);
    });

    it('periods in Arabic: Arabic column names and labels, the same figures', async () => {
      const { rows } = await ok(`reports/revenue?${period}&format=csv&part=periods`, 'ar');
      expect(rows[0]).toEqual(header(PERIOD_COLUMNS, 'ar'));
      expect(rows[2][0]).toBe(msg('reports.rows.total', 'ar'));
      expect(rows[2][2]).toBe('450.00');
    });

    it('methods: received, refunded and net per method (translated), the insurance companies and the total', async () => {
      const en = await ok(`reports/revenue?${period}&format=csv&part=methods`);
      expect(en.rows).toEqual([
        header(['method', 'received', 'refunded', 'net'].map(c)),
        [msg('reports.methods.cash'), '100.00', '0.00', '100.00'],
        [msg('reports.methods.card'), '100.00', '10.00', '90.00'],
        [msg('reports.methods.bank_transfer'), '0.00', '0.00', '0.00'],
        [msg('reports.methods.other'), '0.00', '0.00', '0.00'],
        [msg('reports.rows.insurers'), '75.00', '', '75.00'],
        [msg('reports.rows.total'), '', '', '265.00'],
      ]);
      const ar = await ok(`reports/revenue?${period}&format=csv&part=methods`, 'ar');
      expect(ar.rows.map((r) => r[0])).toEqual([
        msg(c('method'), 'ar'), msg('reports.methods.cash', 'ar'), msg('reports.methods.card', 'ar'), msg('reports.methods.bank_transfer', 'ar'),
        msg('reports.methods.other', 'ar'), msg('reports.rows.insurers', 'ar'), msg('reports.rows.total', 'ar'),
      ]);
    });

    it('by doctor: every provider, Not linked, Insurance companies and the total (names in the request language)', async () => {
      const en = await ok(`reports/revenue/by-doctor?${period}&format=csv`);
      expect(en.rows).toEqual([
        header(['provider', 'visits', 'billed', 'credit_notes', 'net_billed', 'collected_patients', 'per_visit'].map(c)),
        ['doctor User', '1', '100.00', '20.00', '80.00', '100.00', '80.00'],
        ['Admin User', '0', '0.00', '0.00', '0.00', '0.00', ''],
        ['doctor2 User', '0', '0.00', '0.00', '0.00', '0.00', ''],
        [msg('reports.rows.not_linked'), '', '350.00', '0.00', '350.00', '90.00', ''],
        [msg('reports.rows.insurers'), '', '', '', '', '75.00', ''],
        [msg('reports.rows.total'), '1', '450.00', '20.00', '430.00', '265.00', ''],
      ]);
      // US7 scenario 1: Arabic column names, the same rows and totals.
      const ar = await ok(`reports/revenue/by-doctor?${period}&format=csv`, 'ar');
      expect(ar.rows[0]).toEqual(header(['provider', 'visits', 'billed', 'credit_notes', 'net_billed', 'collected_patients', 'per_visit'].map(c), 'ar'));
      expect(ar.rows[1][0]).toBe('دينا الطبيبة');
      expect(ar.rows.slice(1).map((r) => r.slice(1))).toEqual(en.rows.slice(1).map((r) => r.slice(1)));
    });

    it('by service: items with quantity, amount and share, then the signed reconciling rows down to net billed', async () => {
      const { rows } = await ok(`reports/revenue/by-service?${period}&format=csv`);
      expect(rows[0]).toEqual(header(['item', 'category', 'quantity', 'amount', 'share'].map(c)));
      const item = (label: string) => rows.find((r) => r[0] === label);
      expect(item('Crown')).toEqual(['Crown', '', '1', '300.00', '66.67']);
      expect(item('Filling')).toEqual(['Filling', '', '1', '100.00', '22.22']);
      expect(item('Night guard')).toEqual(['Night guard', '', '1', '50.00', '11.11']);
      // 062 FR-043: the services' subtotal (300 + 100 + 50) comes before the reconciling rows
      expect(rows.slice(-5)).toEqual([
        [msg('reports.rows.subtotal'), '', '', '450.00', ''],
        [msg('reports.rows.invoice_discounts'), '', '', '0.00', ''],
        [msg('reports.rows.vat'), '', '', '0.00', ''],
        // A negative amount is a number, never guarded as a formula.
        [msg('reports.rows.credit_notes'), '', '', '-20.00', ''],
        [msg('reports.rows.net_billed'), '', '', '430.00', ''],
      ]);
    });
  });

  describe('appointments', () => {
    it('status: a row per status (translated), then rescheduled, total, settled, not closed and the two rates in percent', async () => {
      const { rows } = await ok(`reports/appointments?${period}&format=csv`);
      const status = (s: string) => msg(`reports.statuses.${s}`);
      expect(rows).toEqual([
        header(['status', 'count'].map(c)),
        [status('scheduled'), '1'],
        [status('confirmed'), '0'],
        [status('awaiting_payment'), '0'],
        [status('checked_in'), '0'],
        [status('in_progress'), '0'],
        [status('completed'), '1'],
        [status('cancelled'), '1'],
        [status('no_show'), '2'],
        [msg('reports.rows.rescheduled'), '0'],
        [msg('reports.rows.total'), '5'],
        [msg('reports.rows.settled'), '4'],
        [msg('reports.rows.not_closed'), '0'],
        [msg('reports.rows.no_show_rate'), '50.00'],
        [msg('reports.rows.cancellation_rate'), '25.00'],
      ]);
      const ar = await ok(`reports/appointments?${period}&format=csv&part=status`, 'ar');
      expect(ar.rows[6][0]).toBe(msg('reports.statuses.completed', 'ar'));
      expect(ar.rows[3][0]).toBe(msg('reports.statuses.awaiting_payment', 'ar'));
    });

    it('providers: each provider\'s counts and rates', async () => {
      const { rows } = await ok(`reports/appointments?${period}&format=csv&part=providers`);
      expect(rows).toEqual([
        header(['provider', 'total', 'completed', 'cancelled', 'no_shows', 'rescheduled', 'no_show_rate', 'cancellation_rate'].map(c)),
        ['doctor User', '3', '1', '0', '1', '0', '50.00', '0.00'],
        ['doctor2 User', '2', '0', '1', '1', '0', '50.00', '50.00'],
        ['Admin User', '0', '0', '0', '0', '0', '', ''],
      ]);
    });

    it('trend: a row per bucket', async () => {
      const { rows } = await ok(`reports/appointments?${period}&format=csv&part=trend`);
      expect(rows).toEqual([header(['period_start', 'period_end', 'total', 'completed', 'cancelled', 'no_shows'].map(c)), [day, day, '5', '1', '1', '2']]);
    });
  });

  describe('no-shows', () => {
    it('list: newest first, every row; a name or phone that could run as a formula is neutralised (§21 Reporting #17)', async () => {
      const { rows, text } = await ok(`reports/no-shows?${period}&format=csv`);
      expect(rows[0]).toEqual(header(['date', 'time', 'appointment_number', 'patient', 'phone', 'provider', 'no_show_count', 'rebooked_on'].map(c)));
      expect(rows).toHaveLength(3);
      expect(rows[1]).toEqual([day, '09:30', expect.stringMatching(/^APT-/), 'Sara Ali', `'${people.sara.phone}`, 'doctor2 User', '0', '']);
      expect(rows[2]).toEqual([day, '09:00', expect.stringMatching(/^APT-/), "'=SUM(A1:A2) Danger", `'${people.danger.phone}`, 'doctor User', '3', '']);
      expect(text).not.toMatch(/(^|,)=SUM/m);
      // In Arabic the Arabic name is used when the patient has one.
      const ar = await ok(`reports/no-shows?${period}&format=csv&part=list`, 'ar');
      expect(ar.rows[1][3]).toBe('سارة علي');
    });

    it('repeat: the patients with 3 or more no-shows in all', async () => {
      const { rows } = await ok(`reports/no-shows?${period}&format=csv&part=repeat`);
      expect(rows).toEqual([
        header(['patient_number', 'patient', 'phone', 'no_shows', 'last_no_show'].map(c)),
        [people.danger.patient_number, "'=SUM(A1:A2) Danger", `'${people.danger.phone}`, '3', day],
      ]);
    });
  });

  describe('patients', () => {
    it('seen: a row per bucket and the total', async () => {
      const { rows } = await ok(`reports/patients?${period}&format=csv`);
      expect(rows).toEqual([
        header(['period_start', 'period_end', 'seen', 'new', 'returning'].map(c)),
        [day, day, '1', '1', '0'],
        [msg('reports.rows.total'), '', '1', '1', '0'],
      ]);
    });

    it('acquisition: every source (translated) with registered, share and first visits, and the total', async () => {
      const { rows } = await ok(`reports/patients?${period}&format=csv&part=acquisition`);
      const source = (s: string) => msg(`reports.sources.${s}`);
      expect(rows).toEqual([
        header(['source', 'registered', 'share', 'converted'].map(c)),
        [source('walk_in'), '0', '0.00', '0'],
        [source('social_media'), '1', '100.00', '0'],
        [source('referral'), '0', '0.00', '0'],
        [source('insurance'), '0', '0.00', '0'],
        [source('advertising'), '0', '0.00', '0'],
        [source('other'), '0', '0.00', '0'],
        [source('not_recorded'), '0', '0.00', '0'],
        [msg('reports.rows.total'), '1', '', '0'],
      ]);
      const ar = await ok(`reports/patients?${period}&format=csv&part=acquisition`, 'ar');
      expect(ar.rows[2][0]).toBe(msg('reports.sources.social_media', 'ar'));
    });
  });

  describe('outstanding', () => {
    it('rows: every patient owing, largest first, with the buckets, dates and the total row', async () => {
      const { rows } = await ok('reports/outstanding?format=csv');
      expect(rows[0]).toEqual(
        header(['patient_number', 'patient', 'phone', 'invoices', 'outstanding'].map(c)).concat(
          ['not_due', 'd1_30', 'd31_60', 'd61_90', 'over_90'].map((b) => msg(`reports.buckets.${b}`)),
          header(['oldest_due_date', 'last_payment', 'credit_due'].map(c))
        )
      );
      expect(rows).toHaveLength(4);
      expect(rows[1].slice(0, 5)).toEqual([people.danger.patient_number, "'=SUM(A1:A2) Danger", `'${people.danger.phone}`, '1', '210.00']);
      expect(rows[1][10]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(rows[1][11]).toBe(day);
      expect(rows[2].slice(0, 5)).toEqual([people.sara.patient_number, 'Sara Ali', `'${people.sara.phone}`, '1', '50.00']);
      expect(rows[2][11]).toBe('');
      // The buckets of each row add up to its outstanding.
      for (const row of rows.slice(1, 3)) expect(row.slice(5, 10).reduce((s, v) => s + Math.round(Number(v) * 100), 0)).toBe(Math.round(Number(row[4]) * 100));
      expect(rows[3].slice(0, 5)).toEqual([msg('reports.rows.total'), '', '', '2', '260.00']);
      expect(rows[3][12]).toBe('0.00');
    });

    it('in Arabic: Arabic column names and names intact', async () => {
      const { rows } = await ok('reports/outstanding?format=csv', 'ar');
      expect(rows[0][1]).toBe(msg(c('patient'), 'ar'));
      expect(rows[0][5]).toBe(msg('reports.buckets.not_due', 'ar'));
      expect(rows[2][1]).toBe('سارة علي');
    });

    it('follows the minimum balance like the screen', async () => {
      const { rows } = await ok('reports/outstanding?format=csv&min_balance=100');
      expect(rows).toHaveLength(3);
      expect(rows[2].slice(3, 5)).toEqual(['1', '210.00']);
    });
  });

  describe('audit (FR-037, R16)', () => {
    it('records one export entry per download, naming the report, the table and the filters', async () => {
      const description = `export revenue/methods csv ${day}..${day} branch ${ctx.branchId} provider all`;
      await ok(`reports/revenue?${period}&branch_id=${ctx.branchId}&format=csv&part=methods`);
      const entry = await waitForAudit({ action: 'export', entity_type: 'report', description });
      expect(entry).toMatchObject({ organization_id: ctx.organizationId, user_id: ctx.userId, entity_id: ctx.organizationId, branch_id: ctx.branchId });
      expect(await expectNoAudit({ action: 'export', description })).toBe(1);

      // 047 (MVP v1.45 §6 rule 35): a doctor works in their branches — the report defaults to their active branch.
      const doctorDescription = `export revenue_by_doctor/rows csv ${day}..${day} branch ${ctx.branchId} provider ${ctx.doctor.id}`;
      await ok(`reports/revenue/by-doctor?${period}&format=csv`, 'en', ctx.doctor.token);
      await waitForAudit({ action: 'export', entity_type: 'report', description: doctorDescription, user_id: ctx.doctor.id });
    });

    it('records nothing for a report read on screen', async () => {
      const before = await expectNoAudit({ entity_type: 'report' });
      for (const path of ['revenue', 'revenue/by-doctor', 'revenue/by-service', 'appointments', 'no-shows', 'patients']) {
        expect((await request(app).get(`/api/v1/reports/${path}?${period}`).set(bearer(ctx.ownerToken))).status).toBe(200);
      }
      expect((await request(app).get('/api/v1/reports/outstanding').set(bearer(ctx.ownerToken))).status).toBe(200);
      expect((await request(app).get('/api/v1/reports/dashboard').set(bearer(ctx.ownerToken))).status).toBe(200);
      expect(await expectNoAudit({ entity_type: 'report' })).toBe(before);
    });

    it('records nothing for a refused download', async () => {
      const before = await expectNoAudit({ action: 'export', entity_type: 'report' });
      expect((await csv('reports/outstanding?format=csv', 'en', ctx.doctor.token)).status).toBe(403);
      expect(await expectNoAudit({ action: 'export', entity_type: 'report' })).toBe(before);
    });
  });

  describe('lists over 10 000 rows', () => {
    it('refuses the no-show list of a period with 10 001 no-shows (422) but still sends its repeat table', async () => {
      const busy = addDays(day, -100);
      const patientId = people.danger.id;
      for (let start = 0; start < 10_001; start += 2_000) {
        const count = Math.min(2_000, 10_001 - start);
        await insertAppointments(ctx.userId, Array.from({ length: count }, () => ({ date: busy, status: 'no_show' as const, providerId: ctx.doctor.id, patientId, branchId: ctx.branchId })));
      }
      const refused = await request(app).get(`/api/v1/reports/no-shows?from=${busy}&to=${busy}&format=csv`).set(bearer(ctx.ownerToken));
      expect(refused.status).toBe(422);
      expect(refused.body.message).toBe(msg('reports.too_many_rows'));
      const repeat = await ok(`reports/no-shows?from=${busy}&to=${busy}&format=csv&part=repeat`);
      expect(repeat.rows).toHaveLength(2);
    }, 60_000);

    it('refuses the outstanding list over the limit (422), with nothing recorded', async () => {
      csvLimits.maxRows = 1;
      try {
        const before = await expectNoAudit({ action: 'export', entity_type: 'report' });
        const refused = await request(app).get('/api/v1/reports/outstanding?format=csv').set(bearer(ctx.ownerToken));
        expect(refused.status).toBe(422);
        expect(refused.body.message).toBe(msg('reports.too_many_rows'));
        expect(await expectNoAudit({ action: 'export', entity_type: 'report' })).toBe(before);
        // At the limit it is sent.
        expect((await csv('reports/outstanding?format=csv&min_balance=100')).status).toBe(200);
      } finally {
        csvLimits.maxRows = 10_000;
      }
    });
  });
});
