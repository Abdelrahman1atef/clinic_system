import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';

/** 027 (data-model.md): the `platform_core` migration — slugs, countries, immutability trigger, audit actor CHECK. */
const SLUG_FORMAT = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_platform_core'));
  if (!folder) throw new Error('platform_core migration not found');
  return fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
};

/** The slug backfill statement of the data step (from its WITH clause to the end of the UPDATE). */
const slugBackfill = (): string => {
  const sql = migrationSql();
  const start = sql.indexOf('WITH base AS');
  const marker = 'WHERE o.id = n.id;';
  const end = sql.indexOf(marker, start);
  if (start < 0 || end < 0) throw new Error('slug backfill statement not found');
  return sql.slice(start, end + marker.length - 1);
};

beforeEach(resetDb);
afterAll(disconnectDb);

describe('platform_core migration', () => {
  it('gives a new organisation a generated, well-formed, unique slug', async () => {
    const a = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Alpha' } });
    const b = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Alpha' } });
    expect(a.slug).toMatch(SLUG_FORMAT);
    expect(b.slug).toMatch(SLUG_FORMAT);
    expect(a.slug).not.toBe(b.slug);
    expect(a.type).toBe('dental_clinic');
    expect(a.country).toBe('SA');
  });

  it('refuses a malformed or duplicate slug', async () => {
    await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'One', slug: 'one-clinic' } });
    await expect(prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Two', slug: 'one-clinic' } })).rejects.toThrow();
    await expect(prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Bad', slug: 'Bad Slug' } })).rejects.toThrow();
    await expect(prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Bad', slug: '-bad' } })).rejects.toThrow();
  });

  it('backfills slugs from the name, deduplicated -2, -3, with a fallback for non-Latin names', async () => {
    await prisma.$executeRawUnsafe('ALTER TABLE "organizations" ALTER COLUMN "slug" DROP NOT NULL');
    try {
      await prisma.$executeRawUnsafe('ALTER TABLE "organizations" ALTER COLUMN "slug" DROP DEFAULT');
      const names = ['Al Noor Clinic', 'Al Noor Clinic', 'Al   Noor  Clinic!!', 'عيادة', '!!', 'X'];
      for (const name of names) {
        await prisma.$executeRawUnsafe(
          // #250: `currency` and `country` no longer have database defaults, so a raw insert names them. This case is about the slug backfill, so it names the
          // values the defaults used to supply and nothing else changes.
          'INSERT INTO "organizations" (id, name, slug, updated_at, currency, country) VALUES (gen_random_uuid(), $1, NULL, now(), \'SAR\', \'SA\')',
          name
        );
      }
      await prisma.$executeRawUnsafe(slugBackfill());
      const rows = await prisma.$queryRawUnsafe<{ name: string; slug: string }[]>(
        'SELECT name, slug FROM "organizations" ORDER BY created_at, id'
      );
      const slugs = rows.map((r) => r.slug);
      expect(new Set(slugs).size).toBe(slugs.length);
      for (const slug of slugs) expect(slug).toMatch(SLUG_FORMAT);
      expect(slugs[0]).toBe('al-noor-clinic');
      expect(slugs.filter((s) => s.startsWith('al-noor-clinic'))).toEqual(
        expect.arrayContaining(['al-noor-clinic', 'al-noor-clinic-2', 'al-noor-clinic-3'])
      );
    } finally {
      await prisma.$executeRawUnsafe('DELETE FROM "organization_specialties"'); // the suite's trigger (tests/setup/db.ts) gives each insert Dentistry
      await prisma.$executeRawUnsafe('DELETE FROM "organizations"');
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "organizations" ALTER COLUMN "slug" SET DEFAULT ('org-'::text || substr(replace((gen_random_uuid())::text, '-'::text, ''::text), 1, 12))`
      );
      await prisma.$executeRawUnsafe('ALTER TABLE "organizations" ALTER COLUMN "slug" SET NOT NULL');
    }
  });

  it('refuses UPDATE and DELETE on platform_audit_logs', async () => {
    const row = await prisma.platformAuditLog.create({ data: { action: 'auth.bootstrap', outcome: 'success' } });
    await expect(prisma.platformAuditLog.update({ where: { id: row.id }, data: { reason: 'edited' } })).rejects.toThrow(
      /immutable/
    );
    await expect(prisma.platformAuditLog.delete({ where: { id: row.id } })).rejects.toThrow(/immutable/);
  });

  it('requires an audit entry to have a clinic user or a platform administrator', async () => {
    const ctx = await seedOrgBranchAdmin();
    const base = {
      organization_id: ctx.organizationId,
      action: 'update' as const,
      entity_type: 'patient',
      entity_id: ctx.userId,
      description: 'x',
    };
    await expect(prisma.auditLog.create({ data: base })).rejects.toThrow();
    const admin = await prisma.platformAdmin.create({
      data: { name: 'Support', email: 'support@platform.test', role: 'platform_support' },
    });
    await expect(prisma.auditLog.create({ data: { ...base, impersonator_id: admin.id } })).resolves.toBeTruthy();
    await expect(prisma.auditLog.create({ data: { ...base, user_id: ctx.userId } })).resolves.toBeTruthy();
  });

  it('keeps platform administrator e-mails unique case-insensitively', async () => {
    await prisma.platformAdmin.create({ data: { name: 'A', email: 'Ops@Platform.test', role: 'platform_owner' } });
    await expect(
      prisma.platformAdmin.create({ data: { name: 'B', email: 'ops@platform.test', role: 'platform_viewer' } })
    ).rejects.toThrow();
  });

  it('allows one usage row per organisation per day', async () => {
    const org = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Usage' } });
    const date = new Date('2026-10-12T00:00:00Z');
    await prisma.tenantUsageDaily.create({ data: { organization_id: org.id, date } });
    await expect(prisma.tenantUsageDaily.create({ data: { organization_id: org.id, date } })).rejects.toThrow();
  });
});
