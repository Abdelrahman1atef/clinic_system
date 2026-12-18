import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';
import { catchUp, computeDay, computeFor, isoDay, parseDay, rangeFor, utcDay } from '../../src/modules/usage/usage.service';

/**
 * 027 T057 (FR-035–FR-036, SC-010, MVP v1.22 §25 P29): the daily usage rows — one per organisation per date, idempotent
 * reruns, missing days filled at start-up (at most seven back), storage as the sum of document sizes, active users as
 * users who signed in during the last 30 days, and nothing but counts.
 */
const DAY = parseDay('2026-10-10')!;

beforeEach(resetDb);
afterAll(disconnectDb);

const seedClinicData = async () => {
  const ctx = await seedOrgBranchAdmin();
  const doctor = await prisma.user.create({
    data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'doc@usage.test', password_hash: 'x', first_name: 'Doc', last_name: 'Tor',
      is_provider: true, last_login_at: new Date('2026-10-09T10:00:00Z'),
    },
  });
  await prisma.user.create({
    data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'old@usage.test', password_hash: 'x', first_name: 'Old', last_name: 'Login', last_login_at: new Date('2026-07-01T10:00:00Z') },
  });
  await prisma.user.create({
    data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'off@usage.test', password_hash: 'x', first_name: 'Off', last_name: 'User', status: 'inactive', last_login_at: new Date('2026-10-09T10:00:00Z') },
  });
  const patients = await Promise.all(
    [1, 2, 3].map((n) =>
      prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-US-${n}`, first_name: `P${n}`, last_name: 'Usage', phone: `+96650000${n}000`, gender: 'female', date_of_birth: new Date('1990-01-01') } })
    )
  );
  await prisma.patient.update({ where: { id: patients[2].id }, data: { status: 'inactive' } });
  const appointment = (n: number, date: string, status: 'scheduled' | 'cancelled' = 'scheduled') =>
    prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patients[0].id, provider_id: doctor.id, appointment_number: `A-US-${n}`, date: parseDay(date)!, start_time: '09:00',
        end_time: '09:30', duration: 30, created_by: ctx.userId, status,
      },
    });
  await appointment(1, '2026-10-10');
  await appointment(2, '2026-10-10');
  await appointment(3, '2026-10-10', 'cancelled');
  await appointment(4, '2026-10-11');
  const message = (channel: 'whatsapp' | 'sms' | 'email', at: string) =>
    prisma.message.create({
      data: { branch_id: ctx.branchId, patient_id: patients[0].id, template_type: 'general', channel, recipient: 'x', body: 'Hi', status: 'sent', created_at: new Date(at) },
    });
  await message('whatsapp', '2026-10-10T09:00:00Z');
  await message('whatsapp', '2026-10-10T23:59:00Z');
  await message('whatsapp', '2026-10-11T00:01:00Z');
  await message('sms', '2026-10-10T12:00:00Z');
  const document = (n: number, size: number, archived = false) =>
    prisma.document.create({
      data: {
        branch_id: ctx.branchId, patient_id: patients[0].id, uploaded_by: ctx.userId, file_name: `f${n}.pdf`, file_path: `k/${n}`, file_size: size,
        mime_type: 'application/pdf', category: 'report', archived_at: archived ? new Date() : null,
      },
    });
  await document(1, 1000);
  await document(2, 2500);
  await document(3, 500, true);
  return ctx;
};

describe('compute', () => {
  it('counts users, active users, providers, branches, patients, the day\'s appointments and messages, and documents', async () => {
    const ctx = await seedClinicData();
    const row = await computeFor(ctx.organizationId, DAY);
    expect(row).toMatchObject({
      users: 3, // the admin, the doctor and the old one; the inactive user is not counted
      active_users: 1, // only the doctor signed in within 30 days of the date
      providers: 1,
      branches: 1,
      patients: 2,
      appointments: 2, // 10 Oct, cancelled excluded
      messages_whatsapp: 2,
      messages_sms: 1,
      messages_email: 0,
      documents: 2, // archived excluded
    });
    expect(Number(row.storage_bytes)).toBe(4000); // all documents, archived included: the bytes are still stored
  });

  it('stores nothing that is not a count', async () => {
    const ctx = await seedClinicData();
    await computeFor(ctx.organizationId, DAY);
    const stored = await prisma.tenantUsageDaily.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
    expect(Object.keys(stored).sort()).toEqual(
      [
        'active_users', 'appointments', 'branches', 'computed_at', 'date', 'documents', 'messages_email', 'messages_sms', 'messages_whatsapp', 'organization_id',
        'patients', 'providers', 'storage_bytes', 'users',
      ].sort()
    );
  });

  it('keeps organisations apart', async () => {
    const a = await seedClinicData();
    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Empty Clinic' } });
    await computeFor(a.organizationId, DAY);
    await computeFor(other.id, DAY);
    const empty = await prisma.tenantUsageDaily.findUniqueOrThrow({ where: { organization_id_date: { organization_id: other.id, date: DAY } } });
    expect(empty).toMatchObject({ users: 0, patients: 0, appointments: 0, documents: 0 });
    expect(Number(empty.storage_bytes)).toBe(0);
  });
});

describe('one row per organisation per date', () => {
  it('writes every organisation once and reruns without duplicating', async () => {
    const a = await seedClinicData();
    const b = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Second' } });
    expect(await computeDay(DAY)).toEqual({ computed: 2, failed: 0 });
    await computeDay(DAY);
    await computeDay(DAY);
    expect(await prisma.tenantUsageDaily.count({ where: { date: DAY } })).toBe(2);
    expect(await prisma.tenantUsageDaily.count({ where: { organization_id: a.organizationId } })).toBe(1);
    expect(await prisma.tenantUsageDaily.count({ where: { organization_id: b.id } })).toBe(1);
  });

  it('a rerun picks up changes (the row is replaced, not appended)', async () => {
    const ctx = await seedClinicData();
    await computeFor(ctx.organizationId, DAY);
    await prisma.document.deleteMany({});
    const row = await computeFor(ctx.organizationId, DAY);
    expect(row.documents).toBe(0);
    expect(Number(row.storage_bytes)).toBe(0);
    expect(await prisma.tenantUsageDaily.count({ where: { organization_id: ctx.organizationId } })).toBe(1);
  });

  it('keeps recording a suspended or cancelled organisation (P14)', async () => {
    const org = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Cancelled', status: 'cancelled' } });
    await computeDay(DAY);
    expect(await prisma.tenantUsageDaily.count({ where: { organization_id: org.id } })).toBe(1);
  });
});

describe('start-up catch-up', () => {
  const NOW = new Date('2026-10-12T05:00:00Z');

  it('fills the missing days of the last seven (yesterday back), leaving existing rows alone', async () => {
    const ctx = await seedClinicData();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { created_at: new Date('2026-09-01T00:00:00Z') } });
    const existing = await computeFor(ctx.organizationId, parseDay('2026-10-09')!);
    const filled = await catchUp(NOW);
    const days = (await prisma.tenantUsageDaily.findMany({ where: { organization_id: ctx.organizationId }, orderBy: { date: 'asc' } })).map((r) => isoDay(r.date));
    expect(days).toEqual(['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11']);
    expect(filled).toBeGreaterThanOrEqual(6);
    const again = await prisma.tenantUsageDaily.findFirstOrThrow({ where: { organization_id: ctx.organizationId, date: parseDay('2026-10-09')! } });
    expect(again.computed_at.getTime()).toBe(existing.computed_at.getTime());
  });

  it('never reaches back further than seven days and is a no-op when nothing is missing', async () => {
    const ctx = await seedClinicData();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { created_at: new Date('2026-01-01T00:00:00Z') } });
    await catchUp(NOW);
    expect(await prisma.tenantUsageDaily.count({ where: { organization_id: ctx.organizationId, date: { lt: parseDay('2026-10-05')! } } })).toBe(0);
    expect(await catchUp(NOW)).toBe(0);
  });

  it('does not invent days before an organisation existed', async () => {
    const org = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Young', created_at: new Date('2026-10-10T08:00:00Z') } });
    await catchUp(NOW);
    const days = (await prisma.tenantUsageDaily.findMany({ where: { organization_id: org.id }, orderBy: { date: 'asc' } })).map((r) => isoDay(r.date));
    expect(days).toEqual(['2026-10-10', '2026-10-11']);
  });
});

describe('reading a range', () => {
  it('returns the rows in date order as plain values', async () => {
    const ctx = await seedClinicData();
    await computeFor(ctx.organizationId, parseDay('2026-10-11')!);
    await computeFor(ctx.organizationId, DAY);
    const rows = await rangeFor(ctx.organizationId, parseDay('2026-10-01')!, parseDay('2026-10-31')!);
    expect(rows.map((r) => r.date)).toEqual(['2026-10-10', '2026-10-11']);
    expect(typeof rows[0].storage_bytes).toBe('number');
    expect(rows[0]).not.toHaveProperty('organization_id');
  });

  it('parses and prints days in UTC', () => {
    expect(parseDay('2026-02-30')).toBeNull();
    expect(parseDay('26-1-1')).toBeNull();
    expect(isoDay(utcDay(new Date('2026-10-12T23:59:59Z')))).toBe('2026-10-12');
  });
});
