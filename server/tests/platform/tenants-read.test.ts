import { REGISTERED_QUEUES } from '../../src/shared/queue';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { computeFor, parseDay } from '../../src/modules/usage/usage.service';
import { invalidateReads } from '../../src/modules/platform-tenant/platform-tenant.service';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, type PlatformSessionInfo } from '../setup/platform';
import { waitForPlatformAudit } from '../setup/audit';

/**
 * 027 T055 (FR-027–FR-031, FR-035–FR-036, contracts/platform-api.md *Operate*): the operator's read screens — the
 * overview, the clinics list (search, filters, paging, CSV), one clinic (profile, staff metadata, branches, usage,
 * status history, platform audit) — with exact counts and nothing but metadata.
 */
interface Clinic {
  id: string;
  ownerEmail: string;
}

const seedClinic = async (options: { name: string; name_ar?: string; slug: string; country?: string; type?: 'dental_clinic' | 'hospital'; status?: 'active' | 'suspended'; owner: string }): Promise<Clinic> => {
  const organization = await prisma.organization.create({
    data: {
      name: options.name, name_ar: options.name_ar, slug: options.slug, country: options.country ?? 'SA', type: options.type ?? 'dental_clinic',
      status: options.status ?? 'active', email: `info@${options.slug}.test`, phone: '+966500000000', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'ar',
    },
  });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: `${options.name} Main`, code: 'MAIN', is_main: true } });
  await prisma.branch.create({ data: { organization_id: organization.id, name: `${options.name} Second`, code: 'SEC' } });
  const roles = await provisionRoles(organization.id);
  const base = { organization_id: organization.id, branch_id: branch.id, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4) };
  const owner = await prisma.user.create({
    data: { ...base, email: options.owner, first_name: 'Olga', last_name: 'Owner', user_roles: { create: [{ role_id: roles.owner }] }, last_login_at: new Date('2026-10-09T10:00:00Z') },
  });
  await prisma.user.create({ data: { ...base, email: `doc@${options.slug}.test`, first_name: 'Dan', last_name: 'Doctor', is_provider: true, user_roles: { create: [{ role_id: roles.doctor }] } } });
  await prisma.user.create({ data: { ...base, email: `rec@${options.slug}.test`, first_name: 'Rita', last_name: 'Reception', user_roles: { create: [{ role_id: roles.receptionist }] } } });
  await prisma.patient.create({ data: { branch_id: branch.id, patient_number: `P-${options.slug}`, first_name: 'Pat', last_name: 'Patient', phone: '+966500000001' } });
  void owner;
  return { id: organization.id, ownerEmail: options.owner };
};

let owner: PlatformSessionInfo;
let support: PlatformSessionInfo;
let finance: PlatformSessionInfo;
let viewer: PlatformSessionInfo;
let noor: Clinic;
let lotus: Clinic;
let cancelled: Clinic;

const get = (session: PlatformSessionInfo, path: string) => request(app).get(`${PLATFORM_API}${path}`).set(platformBearer(session.token));

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  noor = await seedClinic({ name: 'Al Noor Dental', name_ar: 'عيادة النور', slug: 'al-noor', owner: 'owner@al-noor.test' });
  lotus = await seedClinic({ name: 'Lotus Hospital', name_ar: 'مستشفى اللوتس', slug: 'lotus', country: 'AE', type: 'hospital', status: 'suspended', owner: 'chief@lotus.test' });
  cancelled = await seedClinic({ name: 'Closed Clinic', slug: 'closed', owner: 'owner@closed.test' });
  await prisma.organization.update({ where: { id: cancelled.id }, data: { status: 'cancelled' } });
  await computeFor(noor.id, parseDay('2026-10-10')!);
  await computeFor(noor.id, parseDay('2026-10-11')!);
  await computeFor(lotus.id, parseDay('2026-10-11')!);
  owner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
  support = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
  finance = await platformSignIn(app, await createAdmin({ role: 'platform_finance' }));
  viewer = await platformSignIn(app, await createAdmin({ role: 'platform_viewer' }));
});
beforeEach(() => invalidateReads());
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('GET /overview', () => {
  it('counts clinics by status, new clinics, today\'s messages, the queues and the errors of the last hour', async () => {
    const res = await get(viewer, '/overview');
    expect(res.status).toBe(200);
    // 034: `deleted` (the terminal status of a removed clinic) is counted too.
    expect(res.body.data.by_status).toEqual({ trialing: 0, active: 1, past_due: 0, suspended: 1, cancelled: 1, deleted: 0 });
    expect(res.body.data.created_7d).toBe(3);
    expect(res.body.data.created_30d).toBe(3);
    expect(res.body.data.messages_today).toEqual({ whatsapp: 0, sms: 0, email: 0 });
    // Every registered queue is listed whatever the test imports: the overview reads the static registry (`REGISTERED_QUEUES`), not the queues that happen to be started.
    expect(Object.keys(res.body.data.queues).sort()).toEqual([...REGISTERED_QUEUES].sort());
    expect(Object.keys(res.body.data.queues)).toEqual(expect.arrayContaining(['einvoice', 'subscription-billing', 'trials']));
    expect(res.body.data.queues.audit).toEqual({ waiting: expect.any(Number), active: expect.any(Number), delayed: expect.any(Number), failed: expect.any(Number) });
    expect(res.body.data.errors_last_hour).toEqual(expect.any(Number));
  });

  it('counts today\'s messages per channel across clinics', async () => {
    const patient = await prisma.patient.findFirstOrThrow({});
    await prisma.message.create({ data: { branch_id: patient.branch_id, patient_id: patient.id, template_type: 'general', channel: 'sms', recipient: 'x', body: 'Hi', status: 'sent' } });
    await invalidateReads();
    expect((await get(viewer, '/overview')).body.data.messages_today).toEqual({ whatsapp: 0, sms: 1, email: 0 });
    await prisma.message.deleteMany({});
  });

  it('is cached for a minute and refreshed when the platform clears its reads', async () => {
    const before = (await get(viewer, '/overview')).body.data.created_30d;
    await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Fresh', slug: 'fresh-one' } });
    expect((await get(viewer, '/overview')).body.data.created_30d).toBe(before);
    await invalidateReads();
    expect((await get(viewer, '/overview')).body.data.created_30d).toBe(before + 1);
    await prisma.organization.deleteMany({ where: { slug: 'fresh-one' } });
  });
});

describe('GET /tenants', () => {
  const names = async (qs: string, session = viewer) => ((await get(session, `/tenants${qs}`)).body.data.items as Array<{ name: string }>).map((i) => i.name);

  it('lists every clinic, newest first, with the usage figures of the latest day', async () => {
    const res = await get(viewer, '/tenants');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ total: 3, page: 1, page_size: 25 });
    expect(res.body.data.items.map((i: { slug: string }) => i.slug)).toEqual(['closed', 'lotus', 'al-noor']);
    const row = res.body.data.items.find((i: { slug: string }) => i.slug === 'al-noor');
    expect(row).toMatchObject({
      id: noor.id, name: 'Al Noor Dental', name_ar: 'عيادة النور', type: 'dental_clinic', country: 'SA', status: 'active',
      branches: 2, active_users: 1, patients: 1, messages_month: 0, storage_bytes: 0,
    });
    expect(row.created_at).toBeTruthy();
    expect(row.last_activity_at).toBeTruthy();
    // A clinic with no usage row yet shows zeros, not nothing.
    expect(res.body.data.items.find((i: { slug: string }) => i.slug === 'closed')).toMatchObject({ branches: 0, patients: 0, storage_bytes: 0 });
  });

  it('searches the English name, the Arabic name, the address name and an owner\'s e-mail', async () => {
    expect(await names('?q=noor')).toEqual(['Al Noor Dental']);
    expect(await names('?q=النور')).toEqual(['Al Noor Dental']);
    expect(await names('?q=lotus')).toEqual(['Lotus Hospital']);
    expect(await names('?q=chief@lotus')).toEqual(['Lotus Hospital']);
    expect(await names('?q=owner@closed')).toEqual(['Closed Clinic']);
    expect(await names('?q=nobody-at-all')).toEqual([]);
  });

  it('treats search characters literally', async () => {
    expect(await names('?q=%25')).toEqual([]);
    expect(await names('?q=_')).toEqual([]);
  });

  it('filters by status, type and country', async () => {
    expect(await names('?status=suspended')).toEqual(['Lotus Hospital']);
    expect(await names('?type=hospital')).toEqual(['Lotus Hospital']);
    expect(await names('?country=ae')).toEqual(['Lotus Hospital']);
    expect(await names('?status=active&country=SA')).toEqual(['Al Noor Dental']);
    expect((await get(viewer, '/tenants?status=nonsense')).status).toBe(400);
    expect((await get(viewer, '/tenants?type=nonsense')).status).toBe(400);
  });

  it('pages', async () => {
    const first = await get(viewer, '/tenants?page_size=2');
    expect(first.body.data).toMatchObject({ total: 3, page: 1, page_size: 2 });
    expect(first.body.data.items).toHaveLength(2);
    const second = await get(viewer, '/tenants?page_size=2&page=2');
    expect(second.body.data.items).toHaveLength(1);
    expect((await get(viewer, '/tenants?page_size=500')).status).toBe(400);
  });

  it('exports CSV with a formula guard to roles with the export right, not to viewers', async () => {
    await prisma.organization.update({ where: { id: noor.id }, data: { name: '=HYPERLINK("http://evil")' } });
    await invalidateReads();
    const res = await get(finance, '/tenants?format=csv');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('Name,Name (Arabic),Address,Type,Country,Status');
    expect(res.text).toContain("'=HYPERLINK");
    expect(res.text).not.toMatch(/(^|,)=HYPERLINK/m);
    expect((await get(support, '/tenants?format=csv')).status).toBe(200);
    expect((await get(viewer, '/tenants?format=csv')).status).toBe(403);
    await prisma.organization.update({ where: { id: noor.id }, data: { name: 'Al Noor Dental' } });
  });
});

describe('one clinic', () => {
  it('shows the profile with the owners and the plan', async () => {
    const res = await get(viewer, `/tenants/${noor.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.tenant).toMatchObject({
      id: noor.id, email: 'info@al-noor.test', phone: '+966500000000', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'ar',
      plan: { code: 'enterprise', name: 'Enterprise' }, owners: [{ name: 'Olga Owner', email: 'owner@al-noor.test' }],
    });
  });

  it('lists staff as metadata with their roles and a locked flag, plus a count per role', async () => {
    const doctor = await prisma.user.findFirstOrThrow({ where: { organization_id: noor.id, email: 'doc@al-noor.test' } });
    await redis.set(`login:lock:${doctor.id}`, '1', 'EX', 600);
    const res = await get(viewer, `/tenants/${noor.id}/staff`);
    expect(res.status).toBe(200);
    expect(res.body.data.by_role).toEqual({ owner: 1, doctor: 1, receptionist: 1 });
    const items = res.body.data.items as Array<{ email: string; roles: string[]; locked: boolean; name: string }>;
    expect(items).toHaveLength(3);
    expect(items.find((i) => i.email === 'doc@al-noor.test')).toMatchObject({ name: 'Dan Doctor', roles: ['doctor'], locked: true, status: 'active' });
    expect(items.find((i) => i.email === 'owner@al-noor.test')).toMatchObject({ locked: false });
    expect(Object.keys(items[0]).sort()).toEqual(['email', 'factor', 'id', 'last_login_at', 'locked', 'name', 'roles', 'status']);
  });

  it('lists the branches, the main one first', async () => {
    const res = await get(viewer, `/tenants/${noor.id}/branches`);
    expect(res.body.data.items.map((b: { code: string }) => b.code)).toEqual(['MAIN', 'SEC']);
    expect(res.body.data.items[0]).toMatchObject({ is_main: true, status: 'active', country: 'SA' });
  });

  it('returns the usage rows in a date range, at most a year', async () => {
    const res = await get(viewer, `/tenants/${noor.id}/usage?from=2026-10-01&to=2026-10-31`);
    expect(res.body.data.items.map((r: { date: string }) => r.date)).toEqual(['2026-10-10', '2026-10-11']);
    expect(res.body.data.items[0]).toMatchObject({ branches: 2, patients: 1, storage_bytes: 0 });
    expect((await get(viewer, `/tenants/${noor.id}/usage?from=2026-10-01&to=2026-09-01`)).status).toBe(400);
    expect((await get(viewer, `/tenants/${noor.id}/usage?from=2024-01-01&to=2026-10-31`)).status).toBe(400);
    expect((await get(viewer, `/tenants/${noor.id}/usage?from=2026-13-01`)).status).toBe(400);
    expect((await get(viewer, `/tenants/${noor.id}/usage?from=2025-10-12&to=2026-10-11`)).status).toBe(200);
    expect((await get(viewer, `/tenants/${noor.id}/usage`)).status).toBe(200);
  });

  it('shows the status history, newest first, with the administrator', async () => {
    const admin = await createAdmin({ role: 'platform_owner' });
    await prisma.organizationStatusChange.createMany({
      data: [
        { organization_id: lotus.id, from_status: null, to_status: 'active', reason: 'Created', created_at: new Date('2026-10-01T10:00:00Z') },
        { organization_id: lotus.id, from_status: 'active', to_status: 'suspended', reason: 'Unpaid invoice', platform_admin_id: admin.id, created_at: new Date('2026-10-05T10:00:00Z') },
      ],
    });
    const res = await get(viewer, `/tenants/${lotus.id}/status-history`);
    const items = res.body.data.items as Array<{ to_status: string; reason: string; admin: { id: string } | null }>;
    expect(items.filter((i) => i.reason === 'Unpaid invoice' || i.reason === 'Created').map((i) => [i.to_status, i.reason, i.admin?.id ?? null])).toEqual([
      ['suspended', 'Unpaid invoice', admin.id],
      ['active', 'Created', null],
    ]);
  });

  it('shows the platform audit entries of the clinic to owners and support only', async () => {
    await get(owner, `/tenants/${noor.id}`);
    await settle();
    const res = await get(support, `/tenants/${noor.id}/audit-logs`);
    expect(res.status).toBe(200);
    expect((res.body.data.items as Array<{ action: string }>).some((i) => i.action === 'tenant.read')).toBe(true);
    expect((await get(viewer, `/tenants/${noor.id}/audit-logs`)).status).toBe(403);
    expect((await get(finance, `/tenants/${noor.id}/audit-logs`)).status).toBe(403);
  });

  it('answers 404 for an unknown clinic and 400 for a malformed id', async () => {
    const unknown = '00000000-0000-4000-8000-000000000001';
    for (const path of ['', '/staff', '/branches', '/features', '/usage', '/status-history', '/audit-logs']) {
      expect((await get(owner, `/tenants/${unknown}${path}`)).status).toBe(404);
      expect((await get(owner, `/tenants/not-a-uuid${path}`)).status).toBe(400);
    }
  });

  it('records each read as an audit entry naming the clinic', async () => {
    await get(owner, `/tenants/${noor.id}/staff`);
    await settle();
    const entry = await waitForPlatformAudit({ action: 'tenant.staff', organization_id: noor.id });
    expect(entry).toMatchObject({ target_type: 'organization', target_id: noor.id, outcome: 'success' });
  });
});
