import dotenv from 'dotenv';
dotenv.config();

import { assertNotProduction } from '../src/shared/deployment';
import { env } from '../src/config/env';
import prisma from '../src/config/db';
import { bypassDb } from '../src/config/db-bypass';
import redisClient from '../src/config/redis';
import * as tenantDeletionService from '../src/modules/tenant-deletion/tenant-deletion.service';
import { runAsOrganization } from '../src/shared/request-context';
import { DENTAL_CATALOGUE, DENTAL_CATEGORIES, dentalDefaultPrice, dentalReferencePrice } from '../src/modules/service/dental-catalogue.seed';

assertNotProduction('reset-local-clinics-and-seed-dental');

const KEEP_ORGANIZATION_ID = process.argv.find((arg) => arg.startsWith('--keep-id='))?.slice('--keep-id='.length);
const APPLY = process.argv.includes('--apply');
const expectedLocalDatabase = { host: 'localhost', port: '5433', database: 'clinic_system' };

const databaseTarget = (value: string, label: string) => {
  const parsed = new URL(value);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, '')).split('?')[0];
  if (parsed.hostname !== expectedLocalDatabase.host || parsed.port !== expectedLocalDatabase.port || database !== expectedLocalDatabase.database) {
    throw new Error(`${label} must point to localhost:5433/clinic_system; refused to connect to any other database.`);
  }
};

const assertLocalDevelopment = () => {
  if (process.env.NODE_ENV !== 'development') throw new Error('This command only runs with NODE_ENV=development.');
  databaseTarget(env.DATABASE_URL, 'DATABASE_URL');
  databaseTarget(env.DATABASE_BYPASS_URL ?? env.DATABASE_URL, 'DATABASE_BYPASS_URL');
};

const normalize = (value: string) => value.trim().toLocaleLowerCase('en').replace(/\s+/g, ' ');
const dateOnly = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

const reconcileDentalCatalogue = async (organizationId: string) => runAsOrganization(organizationId, async () => {
  const summary = await bypassDb.$transaction(async (tx) => {
    const organization = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { currency: true } });
    const sar = organization.currency.toUpperCase() === 'SAR';
    const branches = await tx.branch.findMany({ where: { organization_id: organizationId }, orderBy: { created_at: 'asc' }, select: { id: true } });
    if (branches.length === 0) throw new Error('The clinic has no branch to seed.');

    const existingCategories = await tx.serviceCategory.findMany({ where: { organization_id: organizationId } });
    const categoryByName = new Map(existingCategories.map((category) => [normalize(category.name), category.id]));
    const categoryIds = new Set<string>();
    for (const category of DENTAL_CATEGORIES) {
      const found = categoryByName.get(normalize(category.name));
      const row = found
        ? await tx.serviceCategory.update({ where: { id: found }, data: { name: category.name, name_ar: category.name_ar, sort_order: category.sort_order } })
        : await tx.serviceCategory.create({ data: { organization_id: organizationId, ...category } });
      categoryIds.add(row.id);
      categoryByName.set(normalize(category.name), row.id);
    }

    // The selection, not the model: `findMany()` without a select resolves to full service rows, and the map only ever
    // holds what this reconciliation reads (079 #281 - the script was outside every tsconfig until this PR).
    type ServiceRow = { id: string; code: string | null; name: string };
    const existingByBranch = new Map<string, ServiceRow[]>();
    for (const branch of branches) {
      existingByBranch.set(branch.id, await tx.service.findMany({ where: { organization_id: organizationId, branch_id: branch.id }, select: { id: true, code: true, name: true } }));
    }

    const codes = DENTAL_CATALOGUE.flatMap((entry) => entry.code ? [entry.code] : []);
    // The codes belong to the organisation, so only its oldest branch stores each code. Other branches resolve it by name.
    await tx.service.updateMany({ where: { organization_id: organizationId, code: { in: codes } }, data: { code: null } });

    const claimed = new Set<string>();
    let created = 0;
    let updated = 0;
    const codesByBranch = new Map<string, string>();
    for (const [branchIndex, branch] of branches.entries()) {
      const current = existingByBranch.get(branch.id) ?? [];
      for (const entry of DENTAL_CATALOGUE) {
        const names = new Set([entry.name, ...(entry.aliases ?? [])].map(normalize));
        const match = current.find((row) => !claimed.has(row.id) && entry.code && row.code?.toUpperCase() === entry.code)
          ?? current.find((row) => !claimed.has(row.id) && names.has(normalize(row.name)));
        const categoryId = categoryByName.get(normalize(entry.category));
        if (!categoryId) throw new Error(`Missing category for ${entry.name}.`);

        const range = dentalReferencePrice(entry.price);
        const referenceEn = range
          ? `Approximate source reference: ${range}. ${sar ? 'Editable default uses the range midpoint.' : 'Set the local price before activation.'}`
          : 'No source price was supplied. Set a clinic price before activation.';
        const referenceAr = range
          ? `السعر التقريبي في المصدر: ${range}. ${sar ? 'السعر الافتراضي القابل للتعديل هو منتصف النطاق.' : 'يُحدد السعر المحلي قبل التفعيل.'}`
          : 'لم يرد سعر في المصدر. يُحدد سعر العيادة قبل التفعيل.';
        const description = [entry.review?.en, entry.review?.ar, referenceEn, referenceAr].filter(Boolean).join('\n');
        const data = {
          name: entry.name,
          name_ar: entry.name_ar,
          code: entry.code && branchIndex === 0 ? entry.code : null,
          category_id: categoryId,
          description,
          duration: entry.duration ?? 30,
          default_price: sar && entry.price ? dentalDefaultPrice(entry) : 0,
          status: sar && entry.price && !entry.review ? 'active' as const : 'inactive' as const,
        };

        if (match) {
          claimed.add(match.id);
          await tx.service.update({ where: { id: match.id }, data });
          updated += 1;
        } else {
          await tx.service.create({ data: { ...data, branch_id: branch.id, organization_id: organizationId } });
          created += 1;
        }
        if (entry.code) codesByBranch.set(entry.code, branch.id);
      }
    }

    const staleIds = [...existingByBranch.values()].flat().filter((row) => !claimed.has(row.id)).map((row) => row.id);
    // Services are never hard-deleted: old items are archived and detached from obsolete categories, preserving history.
    if (staleIds.length) await tx.service.updateMany({ where: { id: { in: staleIds } }, data: { status: 'inactive', category_id: null } });
    await tx.serviceCategory.deleteMany({ where: { organization_id: organizationId, id: { notIn: [...categoryIds] } } });

    const [serviceCount, activeCount, inactiveCount, categoryCount] = await Promise.all([
      tx.service.count({ where: { organization_id: organizationId } }),
      tx.service.count({ where: { organization_id: organizationId, status: 'active' } }),
      tx.service.count({ where: { organization_id: organizationId, status: 'inactive' } }),
      tx.serviceCategory.count({ where: { organization_id: organizationId } }),
    ]);
    return { branches: branches.length, created, updated, archived: staleIds.length, serviceCount, activeCount, inactiveCount, categoryCount };
  }, { maxWait: 30_000, timeout: 120_000 });
  return summary;
});

async function main() {
  assertLocalDevelopment();
  const organizations = await bypassDb.organization.findMany({ orderBy: { created_at: 'asc' } });
  const keep = KEEP_ORGANIZATION_ID
    ? organizations.find((organization) => organization.id === KEEP_ORGANIZATION_ID)
    : organizations.find((organization) => organization.name.trim() === 'Jawda' && organization.currency === 'SAR');
  if (!keep || keep.name.trim() !== 'Jawda' || keep.currency !== 'SAR' || keep.type !== 'dental_clinic') {
    throw new Error('The keep clinic must be the local Jawda dental clinic with SAR currency; pass its exact ID with --keep-id=<id>.');
  }
  if (organizations.length !== 4) throw new Error(`Expected the reviewed local database to have 4 clinics; found ${organizations.length}. Refusing a changed target set.`);

  const remove = organizations.filter((organization) => organization.id !== keep.id && organization.status !== 'deleted');
  const branchCount = await bypassDb.branch.count({ where: { organization_id: keep.id } });
  const oldServices = await bypassDb.service.count({ where: { organization_id: keep.id } });
  process.stdout.write(`Local database: localhost:5433/clinic_system\nKeep: ${keep.name} (${keep.currency}), ${branchCount} branches\nClinics to erase: ${remove.length}\nExisting services in Jawda: ${oldServices}\nSeed catalogue: ${DENTAL_CATALOGUE.length} services, ${DENTAL_CATEGORIES.length} categories\n`);
  if (!APPLY) {
    process.stdout.write('Preview only. Re-run with --keep-id=<id> --apply to delete other clinic data and seed Jawda.\n');
    return;
  }
  if (!KEEP_ORGANIZATION_ID) throw new Error('--apply requires the reviewed --keep-id=<id>.');
  await redisClient.ping();
  const operator = await bypassDb.platformAdmin.findFirst({ where: { status: 'active' }, orderBy: { created_at: 'asc' }, select: { id: true } });
  if (!operator) throw new Error('No active local platform admin is available to record the clinic cleanup.');

  for (const organization of remove) {
    const open = await bypassDb.tenantDeletion.findFirst({ where: { organization_id: organization.id, status: { in: ['scheduled', 'confirmed', 'running'] } } });
    if (open && open.status !== 'running') throw new Error(`Clinic ${organization.name} has an open deletion request; refusing to replace it.`);
    let deletionId = open?.id;
    if (!deletionId) {
      const now = new Date();
      if (organization.status !== 'cancelled') {
        await bypassDb.$transaction(async (tx) => {
          await tx.organization.update({ where: { id: organization.id }, data: { status: 'cancelled', status_changed_at: now, status_cause: 'operator' } });
          await tx.organizationStatusChange.create({
            data: { organization_id: organization.id, from_status: organization.status, to_status: 'cancelled', reason: 'Local development cleanup requested by the project owner.', platform_admin_id: operator.id },
          });
        });
      }
      const deletion = await bypassDb.tenantDeletion.create({
        data: {
          organization_id: organization.id,
          scheduled_for: dateOnly(now),
          retention_ends_at: now,
          scheduled_by_admin_id: operator.id,
          scheduled_reason: 'Local development cleanup requested by the project owner.',
          status: 'running',
          started_at: now,
        },
      });
      deletionId = deletion.id;
    }
    const result = await tenantDeletionService.execute(deletionId, organization.id, new Date());
    if (!result) throw new Error(`Clinic cleanup did not complete for ${organization.name}; its local deletion record can resume it.`);
    process.stdout.write(`Removed tenant data for ${organization.name}; retained its audit tombstone.\n`);
  }

  const seeded = await reconcileDentalCatalogue(keep.id);
  process.stdout.write(`Jawda catalogue replaced: ${JSON.stringify(seeded)}\n`);
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`Local clinic reset failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.all([prisma.$disconnect(), bypassDb.$disconnect()]);
    redisClient.disconnect();
  });
