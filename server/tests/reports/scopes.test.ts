import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, createUserWithRoles, loginAs } from '../setup/auth';
import { seedCycleContext, today, type CycleContext } from '../cycle/fixtures';
import { billedVisit, billingWrites, fixClock, insertAppointments, localInstant, newPatient, readCsv, realClock } from './fixtures';
import { addDays, parseDate } from '../../src/shared/time';
import bcrypt from 'bcryptjs';

/**
 * 025 US6 (FR-025–FR-028, SC-004; MVP v1.20 §15 rule 3; §21 Reporting #13–#15; contracts/endpoints.md *Scope refusals*
 * and *Auth matrix*): reports shaped by role. Owner and Admin read everything (`all`); the doctor (`summary`) their own
 * practice only — own appointments, own patients, own attributed money, never another provider, no outstanding list,
 * no acquisition; the accountant (`financial`) the money only; the receptionist and the assistant nothing. A custom role
 * holding Reports Read with the (c) qualifier is the accountant; a user holding the Doctor and Accountant roles is (c).
 * CSV files follow the same scope as the JSON answers.
 *
 * The day (the organisation's today, VAT 0): the doctor's visit invoice 100 (paid 40 → owes 60), the other doctor's visit
 * invoice 200 (paid 50 → owes 150), a manual invoice 70 (paid), an insurer payment of 300. Appointments: the doctor's —
 * the visit's (completed), no-show 09:00, scheduled 10:30 (the next hour), scheduled 12:00 (a patient registered today);
 * the other doctor's — the visit's (completed), no-show 09:15, cancelled 09:30, scheduled 13:00 (another patient
 * registered today).
 */

type Role = 'owner' | 'admin' | 'doctor' | 'accountant' | 'receptionist' | 'assistant' | 'custom_financial' | 'doctor_accountant';

const ROUTES = ['dashboard', 'revenue', 'revenue/by-doctor', 'revenue/by-service', 'outstanding', 'appointments', 'no-shows', 'patients'] as const;
type Route = (typeof ROUTES)[number];

const MONEY: Route[] = ['dashboard', 'revenue', 'revenue/by-doctor', 'revenue/by-service', 'outstanding'];
const PRACTICE: Route[] = ['dashboard', 'revenue', 'revenue/by-doctor', 'revenue/by-service', 'appointments', 'no-shows', 'patients'];

/** contracts/endpoints.md *Auth matrix*: the routes each caller may read (every other one is 403). */
const ALLOWED: Record<Role, readonly Route[]> = {
  owner: ROUTES,
  admin: ROUTES,
  doctor: PRACTICE,
  accountant: MONEY,
  receptionist: [],
  assistant: [],
  custom_financial: MONEY,
  doctor_accountant: MONEY,
};

/** The routes that take a provider filter (a doctor naming another provider is refused on each). */
const WITH_PROVIDER: Route[] = ['revenue', 'revenue/by-doctor', 'revenue/by-service', 'appointments', 'no-shows'];

describe('reports shaped by role (scopes)', () => {
  let ctx: CycleContext;
  let day: string;
  let period: string;
  const tokens = {} as Record<Role, string>;
  const ids = {} as Record<string, string>;

  const get = (token: string, path: string, query = '') => request(app).get(`/api/v1/reports/${path}${query ? `?${query}` : ''}`).set(bearer(token));
  const read = async <T = Record<string, unknown>>(token: string, path: string, query = '') => {
    const res = await get(token, path, query);
    expect(res.status).toBe(200);
    return res.body.data as T;
  };
  const queryOf = (route: Route) => (route === 'dashboard' || route === 'outstanding' ? '' : period);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    day = today();
    period = `from=${day}&to=${day}`;
    fixClock(day, '10:00');
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 0 } });
    // The fixture's two patients registered long ago (no registration of the day).
    await prisma.patient.updateMany({ where: { branch_id: ctx.branchId }, data: { registration_date: localInstant(addDays(day, -40), '09:00') } });

    tokens.owner = ctx.ownerToken;
    tokens.doctor = ctx.doctor.token;
    tokens.accountant = ctx.accountant.token;
    tokens.receptionist = ctx.receptionist.token;
    tokens.admin = (await createUserWithRoles(app, ctx, ['admin'])).token;
    tokens.assistant = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    tokens.doctor_accountant = (await createUserWithRoles(app, ctx, ['doctor', 'accountant'])).token;

    // A custom role holding only Reports Read with the (c) qualifier (§20 note (c)).
    const reportsRead = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'reports', action: 'read' } } });
    const clerkRole = await prisma.role.create({
      data: {
        organization_id: ctx.organizationId,
        name: 'Finance clerk',
        slug: 'finance-clerk',
        role_permissions: { create: [{ permission_id: reportsRead.id, scope: 'financial' }] },
      },
    });
    await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'clerk-scopes@test.clinic', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Finance', last_name: 'Clerk', user_roles: { create: [{ role_id: clerkRole.id }] },
      },
    });
    tokens.custom_financial = await loginAs(app, 'clerk-scopes@test.clinic');

    // The money of the day.
    const billing = billingWrites(app, ctx.ownerToken);
    const visitPatient = await newPatient({ branchId: ctx.branchId, firstName: 'Own', lastName: 'Visit' });
    const otherPatient = await newPatient({ branchId: ctx.branchId, firstName: 'Other', lastName: 'Visit' });
    const own = await billedVisit(app, ctx, { doctorToken: ctx.doctor.token, patientId: visitPatient.id, procedure: { name: 'Filling', unit_price: '100.00' } });
    const other = await billedVisit(app, ctx, { doctorToken: ctx.otherDoctor.token, patientId: otherPatient.id, procedure: { name: 'Crown', unit_price: '200.00' } });
    ids.ownInvoice = own.invoiceId;
    // The API dates a visit by the UTC day (009); between 00:00 and 03:00 Riyadh time that is yesterday — pin the
    // organisation's day so the suite does not depend on the hour it runs.
    await prisma.encounter.updateMany({ where: { branch_id: ctx.branchId }, data: { encounter_date: parseDate(day) } });
    await billing.pay(own.invoiceId, '40.00', 'cash');
    await billing.pay(other.invoiceId, '50.00', 'card');
    const manual = await billing.issued((await newPatient({ branchId: ctx.branchId })).id, [{ description: 'Night guard', unit_price: 70 }]);
    await billing.pay(manual, '70.00', 'cash');
    const companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Scope Insurer' } })).id;
    await billing.insurerPay(companyId, '300.00', day);

    // The appointments of the day; two patients registered today, each booked with one doctor.
    const D = ctx.doctor.id;
    const O = ctx.otherDoctor.id;
    const newOwn = await newPatient({ branchId: ctx.branchId, registered: localInstant(day, '08:00'), referralSource: 'social_media' });
    const newOther = await newPatient({ branchId: ctx.branchId, registered: localInstant(day, '08:10'), referralSource: 'referral' });
    const patient = async () => (await newPatient({ branchId: ctx.branchId })).id;
    const row = async (status: 'completed' | 'no_show' | 'scheduled' | 'cancelled', startTime: string, providerId: string, patientId?: string) => ({
      date: day, status, startTime, providerId, patientId: patientId ?? (await patient()), branchId: ctx.branchId,
    });
    // Each visit above already made its (completed) walk-in appointment of the day.
    [ids.ownNoShow, ids.ownNext, ids.ownNew, ids.otherNoShow, ids.otherCancelled, ids.otherNew] = await insertAppointments(ctx.userId, [
      await row('no_show', '09:00', D),
      await row('scheduled', '10:30', D),
      await row('scheduled', '12:00', D, newOwn.id),
      await row('no_show', '09:15', O),
      await row('cancelled', '09:30', O),
      await row('scheduled', '13:00', O, newOther.id),
    ]);
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  describe('the §20 replay: every role × every report route (SC-004)', () => {
    const roles = Object.keys(ALLOWED) as Role[];
    it.each(roles)('%s reads exactly the routes its scope allows', async (role) => {
      const statuses: Record<string, number> = {};
      for (const route of ROUTES) statuses[route] = (await get(tokens[role], route, queryOf(route))).status;
      const expected = Object.fromEntries(ROUTES.map((route) => [route, ALLOWED[role].includes(route) ? 200 : 403]));
      expect(statuses).toEqual(expected);
    });

    it('answers every route with the scope of the grant', async () => {
      expect((await read(tokens.owner, 'revenue', period)).scope).toBe('all');
      expect((await read(tokens.admin, 'revenue', period)).scope).toBe('all');
      expect((await read(tokens.doctor, 'revenue', period)).scope).toBe('summary');
      expect((await read(tokens.accountant, 'revenue', period)).scope).toBe('financial');
      expect((await read(tokens.custom_financial, 'revenue', period)).scope).toBe('financial');
      // (b) + (c) through two roles is (c) — §21 Reporting #15, FR-028.
      expect((await read(tokens.doctor_accountant, 'revenue', period)).scope).toBe('financial');
    });

    it('refuses an anonymous caller on every route (401)', async () => {
      for (const route of ROUTES) expect((await request(app).get(`/api/v1/reports/${route}`)).status).toBe(401);
    });
  });

  describe('the doctor: their own practice (summary, §21 Reporting #13)', () => {
    it('dashboard: own appointments, the new patients among them, own revenue, outstanding on own invoices, no insurer figures', async () => {
      const own = await read<{
        scope: string;
        appointments: Record<string, number | null>;
        patients: { new_today: number };
        money: { revenue_today: Record<string, string | null>; outstanding: string; overdue: string; insurers_owe: string | null; month_to_date: Record<string, unknown> };
      }>(tokens.doctor, 'dashboard');
      expect(own.scope).toBe('summary');
      expect(own.appointments).toMatchObject({ total: 4, upcoming_next_hour: 1, completed: 1, no_show: 1, cancelled: 0, rescheduled: 0 });
      expect(own.patients).toEqual({ new_today: 1 });
      expect(own.money.revenue_today).toEqual({ total: '40.00', patients: '40.00', insurers: null });
      expect(own.money.outstanding).toBe('60.00');
      expect(own.money.insurers_owe).toBeNull();
      expect(own.money.month_to_date).toMatchObject({ net_billed: '100.00', collected: '40.00' });

      // The clinic's day, for comparison: every appointment, both registrations, every payment.
      const clinic = await read<typeof own>(tokens.owner, 'dashboard');
      expect(clinic.appointments).toMatchObject({ total: 8, completed: 2, no_show: 2, cancelled: 1 });
      expect(clinic.patients).toEqual({ new_today: 2 });
      expect(clinic.money.revenue_today).toEqual({ total: '460.00', patients: '160.00', insurers: '300.00' });
      expect(clinic.money.outstanding).toBe('210.00');
    });

    it('revenue: own attributed money only, no insurer figures', async () => {
      const own = await read<{ totals: Record<string, string | number | null>; by_method: { insurers: string | null; total: string }; filters: { provider_id: string } }>(
        tokens.doctor, 'revenue', period
      );
      expect(own.filters.provider_id).toBe(ctx.doctor.id);
      expect(own.totals).toMatchObject({ billed: '100.00', net_billed: '100.00', collected_patients: '40.00', collected_insurers: null, collected: '40.00' });
      expect(own.by_method).toMatchObject({ insurers: null, total: '40.00' });
      const clinic = await read<typeof own>(tokens.owner, 'revenue', period);
      expect(clinic.totals).toMatchObject({ billed: '370.00', collected_patients: '160.00', collected_insurers: '300.00', collected: '460.00' });
    });

    it('by doctor: their own row only, no reconciling rows', async () => {
      const own = await read<{ rows: { provider: { id: string } }[]; not_linked: unknown; insurers: unknown; totals: Record<string, unknown> }>(
        tokens.doctor, 'revenue/by-doctor', period
      );
      expect(own.rows.map((r) => r.provider.id)).toEqual([ctx.doctor.id]);
      expect(own.not_linked).toBeNull();
      expect(own.insurers).toBeNull();
      expect(own.totals).toMatchObject({ visits: 1, billed: '100.00', collected_patients: '40.00', collected: '40.00' });
    });

    it('by service: the lines of their own invoices only', async () => {
      const own = await read<{ rows: { key: string; amount: string }[]; net_billed: string }>(tokens.doctor, 'revenue/by-service', period);
      expect(own.rows.find((r) => r.key === 'desc:Filling')?.amount).toBe('100.00');
      expect(own.rows.some((r) => r.key === 'desc:Crown' || r.key === 'desc:Night guard')).toBe(false);
      expect(own.net_billed).toBe('100.00');
      const clinic = await read<typeof own>(tokens.owner, 'revenue/by-service', period);
      expect(clinic.rows.some((r) => r.key === 'desc:Crown')).toBe(true);
    });

    it('appointments and no-shows: their own', async () => {
      const appointments = await read<{ total: number; by_status: Record<string, number>; by_provider: { provider: { id: string } }[] }>(
        tokens.doctor, 'appointments', period
      );
      expect(appointments.total).toBe(4);
      expect(appointments.by_status).toMatchObject({ completed: 1, no_show: 1, scheduled: 2, cancelled: 0 });
      expect(appointments.by_provider.map((r) => r.provider.id)).toEqual([ctx.doctor.id]);
      const noShows = await read<{ items: { appointment: { id: string } }[]; total: number }>(tokens.doctor, 'no-shows', period);
      expect(noShows.items.map((i) => i.appointment.id)).toEqual([ids.ownNoShow]);
      expect(noShows.total).toBe(1);
    });

    it('patients: their own, without acquisition or converted; the acquisition table is refused', async () => {
      const own = await read<{ seen: number; new: number; acquisition: unknown; converted: unknown; registrations: number }>(tokens.doctor, 'patients', period);
      expect(own).toMatchObject({ seen: 1, new: 1, acquisition: null, converted: null, registrations: 1 });
      expect((await read<typeof own>(tokens.owner, 'patients', period)).seen).toBe(2);
      expect((await get(tokens.doctor, 'patients', `${period}&part=acquisition`)).status).toBe(403);
      expect((await get(tokens.doctor, 'patients', `${period}&format=csv&part=acquisition`)).status).toBe(403);
    });

    it('patients: a provider parameter is not one of this report\'s filters — the answer stays their own', async () => {
      const own = await read<{ seen: number; filters: { provider_id: string } }>(tokens.doctor, 'patients', `${period}&provider_id=${ctx.otherDoctor.id}`);
      expect(own.filters.provider_id).toBe(ctx.doctor.id);
      expect(own.seen).toBe(1);
    });

    it.each(WITH_PROVIDER)('%s: another provider is refused (403); naming themselves is allowed', async (route) => {
      expect((await get(tokens.doctor, route, `${period}&provider_id=${ctx.otherDoctor.id}`)).status).toBe(403);
      expect((await get(tokens.doctor, route, `${period}&provider_id=${ctx.doctor.id}`)).status).toBe(200);
    });

    it('outstanding is refused (403)', async () => {
      expect((await get(tokens.doctor, 'outstanding')).status).toBe(403);
    });
  });

  describe('the accountant: the money only (financial, §21 Reporting #14)', () => {
    it.each(['accountant', 'custom_financial', 'doctor_accountant'] as Role[])('%s: dashboard money without the appointment and patient parts', async (role) => {
      const data = await read<{ scope: string; appointments: unknown; patients: unknown; money: { revenue_today: unknown; insurers_owe: string; outstanding: string } }>(
        tokens[role], 'dashboard'
      );
      expect(data.scope).toBe('financial');
      expect(data.appointments).toBeNull();
      expect(data.patients).toBeNull();
      expect(data.money.revenue_today).toEqual({ total: '460.00', patients: '160.00', insurers: '300.00' });
      expect(data.money.outstanding).toBe('210.00');
    });

    it.each(['accountant', 'custom_financial', 'doctor_accountant'] as Role[])('%s: every revenue report and the outstanding list, clinic-wide', async (role) => {
      const revenue = await read<{ totals: Record<string, unknown> }>(tokens[role], 'revenue', period);
      expect(revenue.totals).toMatchObject({ billed: '370.00', collected: '460.00', collected_insurers: '300.00' });
      const byDoctor = await read<{ rows: { provider: { id: string } }[]; not_linked: unknown }>(tokens[role], 'revenue/by-doctor', period);
      expect(byDoctor.rows.map((r) => r.provider.id)).toEqual(expect.arrayContaining([ctx.doctor.id, ctx.otherDoctor.id]));
      expect(byDoctor.not_linked).not.toBeNull();
      const outstanding = await read<{ total: number; totals: { outstanding: string } }>(tokens[role], 'outstanding');
      expect(outstanding).toMatchObject({ total: 2, totals: { outstanding: '210.00' } });
    });

    it.each(['accountant', 'custom_financial', 'doctor_accountant'] as Role[])('%s: appointment, no-show and patient reports are refused (403)', async (role) => {
      for (const route of ['appointments', 'no-shows', 'patients'] as Route[]) expect((await get(tokens[role], route, period)).status).toBe(403);
    });

    it('may filter any provider (financial is clinic-wide)', async () => {
      const filtered = await read<{ totals: { billed: string; collected_insurers: unknown } }>(tokens.accountant, 'revenue', `${period}&provider_id=${ctx.otherDoctor.id}`);
      expect(filtered.totals).toMatchObject({ billed: '200.00', collected_insurers: null });
    });
  });

  describe('CSV files follow the same scope', () => {
    it('the doctor\'s revenue CSV holds their own money only', async () => {
      const csv = await readCsv(app, tokens.doctor, `reports/revenue?${period}&format=csv&part=periods`);
      expect(csv.status).toBe(200);
      const total = csv.rows[csv.rows.length - 1];
      // Total, end, billed, VAT, credit notes, net billed, from patients, from insurers (none for the doctor), collected, ratio.
      expect(total.slice(2, 9)).toEqual(['100.00', '0.00', '0.00', '100.00', '40.00', '', '40.00']);
    });

    it('the doctor\'s by-doctor CSV holds their own row and the total — no Not linked or Insurance companies rows', async () => {
      const csv = await readCsv(app, tokens.doctor, `reports/revenue/by-doctor?${period}&format=csv`);
      expect(csv.status).toBe(200);
      expect(csv.rows).toHaveLength(3);
      expect(csv.rows[1][0]).toBe('doctor User');
      expect(csv.rows[2][0]).toBe('Total');
    });

    it('the doctor\'s no-show CSV lists their own no-shows', async () => {
      const csv = await readCsv(app, tokens.doctor, `reports/no-shows?${period}&format=csv`);
      expect(csv.status).toBe(200);
      expect(csv.rows).toHaveLength(2);
    });

    it('refuses what the JSON refuses', async () => {
      expect((await readCsv(app, tokens.doctor, 'reports/outstanding?format=csv')).status).toBe(403);
      expect((await readCsv(app, tokens.doctor, `reports/revenue?${period}&format=csv&provider_id=${ctx.otherDoctor.id}`)).status).toBe(403);
      expect((await readCsv(app, tokens.accountant, `reports/appointments?${period}&format=csv`)).status).toBe(403);
      expect((await readCsv(app, tokens.accountant, `reports/no-shows?${period}&format=csv&part=repeat`)).status).toBe(403);
      expect((await readCsv(app, tokens.custom_financial, `reports/patients?${period}&format=csv`)).status).toBe(403);
      expect((await readCsv(app, tokens.receptionist, `reports/revenue?${period}&format=csv`)).status).toBe(403);
      expect((await readCsv(app, tokens.assistant, 'reports/outstanding?format=csv')).status).toBe(403);
    });

    it('lets the accountant download the outstanding list', async () => {
      const csv = await readCsv(app, tokens.accountant, 'reports/outstanding?format=csv');
      expect(csv.status).toBe(200);
      // Header, the two patients owing, the total row.
      expect(csv.rows).toHaveLength(4);
    });
  });
});
