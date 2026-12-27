// 028: the global registry (body regions, specialties, their status history) and the organisation_specialties rows —
// cross-organisation by design (the console edits a clinic's specialties from outside it), so it uses the audited bypass
// client. No patient data.
import type { Prisma, SpecialtyStatus } from '@prisma/client';
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';
import db from '../../config/db';

// ---- body regions ----------------------------------------------------------------------------------------------------------

export const listRegions = () => bypassPrisma.bodyRegion.findMany({ orderBy: [{ sort_order: 'asc' }, { name: 'asc' }] });

export const findRegion = (id: string) => bypassPrisma.bodyRegion.findUnique({ where: { id } });

export const regionSlugTaken = async (slug: string, exceptId?: string): Promise<boolean> =>
  (await bypassPrisma.bodyRegion.count({ where: { slug, ...(exceptId ? { id: { not: exceptId } } : {}) } })) > 0;

export const createRegion = (data: Prisma.BodyRegionUncheckedCreateInput) => bypassPrisma.bodyRegion.create({ data });

export const updateRegion = (id: string, data: Prisma.BodyRegionUncheckedUpdateInput) => bypassPrisma.bodyRegion.update({ where: { id }, data });

/** 033 seed: sets the anchor only while it is still null (an operator's choice is never overwritten, even mid-run). */
export const fillRegionAnchor = (id: string, anchor_key: string) => bypassPrisma.bodyRegion.updateMany({ where: { id, anchor_key: null }, data: { anchor_key } });

// ---- specialties -----------------------------------------------------------------------------------------------------------

export const listSpecialties = () => bypassPrisma.specialty.findMany({ orderBy: [{ sort_order: 'asc' }, { name: 'asc' }] });

export const findSpecialty = (id: string) => bypassPrisma.specialty.findUnique({ where: { id } });

export const specialtySlugTaken = async (slug: string, exceptId?: string): Promise<boolean> =>
  (await bypassPrisma.specialty.count({ where: { slug, ...(exceptId ? { id: { not: exceptId } } : {}) } })) > 0;

export const createSpecialty = (data: Prisma.SpecialtyUncheckedCreateInput) => bypassPrisma.specialty.create({ data });

/** 033 seed: writes coverage only while the stored list is still empty (an operator's lines are never overwritten). */
export const fillCoverage = (id: string, coverage: unknown[]) =>
  bypassPrisma.specialty.updateMany({ where: { id, coverage: { equals: [] } }, data: { coverage: coverage as Prisma.InputJsonValue } });

export const updateSpecialty = (id: string, data: Prisma.SpecialtyUncheckedUpdateInput) => bypassPrisma.specialty.update({ where: { id }, data });

/** The new status and its history row together. */
export const changeStatus = (id: string, from: SpecialtyStatus, to: SpecialtyStatus, note: string, platform_admin_id: string) =>
  bypassPrisma.$transaction(async (tx) => {
    const specialty = await tx.specialty.update({ where: { id }, data: { status: to } });
    await tx.specialtyStatusChange.create({ data: { specialty_id: id, from_status: from, to_status: to, note, platform_admin_id } });
    return specialty;
  });

export const listStatusChanges = (specialty_id: string) =>
  bypassPrisma.specialtyStatusChange.findMany({ where: { specialty_id }, orderBy: { created_at: 'desc' }, take: 50 });

export const findManySpecialties = (ids: string[]) => bypassPrisma.specialty.findMany({ where: { id: { in: ids } } });

// ---- organisation specialties ----------------------------------------------------------------------------------------------

export const organizationExists = async (id: string): Promise<boolean> => (await bypassPrisma.organization.count({ where: { id } })) > 0;

export const organizationSpecialties = (organization_id: string) =>
  bypassPrisma.organizationSpecialty.findMany({
    where: { organization_id },
    orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
    select: { is_primary: true, specialty: { select: { id: true, slug: true, name: true, name_ar: true, status: true } } },
  });

/**
 * Replaces the organisation's set in one transaction (the partial unique index allows one primary at a time).
 *
 * 079 WP-12 T079-01: only the rows that leave are deleted. A delete-all would cascade every branch's own set away through
 * `branch_specialties.assignment_fkey` and silently widen every branch back to the organisation's set - the opposite of
 * what the caller asked for.
 */
export const replaceOrganizationSpecialties = (organization_id: string, items: { specialty_id: string; is_primary: boolean }[]) =>
  bypassPrisma.$transaction(async (tx) => {
    const keep = items.map((i) => i.specialty_id);
    await tx.organizationSpecialty.deleteMany({ where: { organization_id, ...(keep.length > 0 ? { specialty_id: { notIn: keep } } : {}) } });
    // The partial unique index allows one primary at a time, so every flag is cleared before any is set.
    await tx.organizationSpecialty.updateMany({ where: { organization_id }, data: { is_primary: false } });
    for (const item of items) {
      await tx.organizationSpecialty.upsert({
        where: { organization_id_specialty_id: { organization_id, specialty_id: item.specialty_id } },
        create: { organization_id, specialty_id: item.specialty_id, is_primary: item.is_primary },
        update: { is_primary: item.is_primary },
      });
    }
  });

export const findBySlug = (slug: string) => bypassPrisma.specialty.findUnique({ where: { slug }, select: { id: true, coverage: true } });

/** The signed-in clinic's own rows — the application client, so the tenant policy applies. */
export const mine = (organization_id: string) =>
  db.organizationSpecialty.findMany({
    where: { organization_id },
    orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
    select: { is_primary: true, specialty: { select: { id: true, slug: true, name: true, name_ar: true } } },
  });

export const findRegionBySlug = (slug: string) => bypassPrisma.bodyRegion.findUnique({ where: { slug }, select: { id: true, anchor_key: true } });

export const recordSeededStatus = (specialty_id: string, to_status: SpecialtyStatus) =>
  bypassPrisma.specialtyStatusChange.create({ data: { specialty_id, from_status: null, to_status, note: 'Seeded starter registry', platform_admin_id: null } });

// ---- 079 WP-12 T079-01: a branch's own subset of the organisation's specialties ------------------------------------------

/**
 * The branch's own rows. Read through `assignment` because that composite relation is the one carrying the specialty: the
 * foreign key to `organization_specialties(organization_id, specialty_id)` is what makes the subset true in the database,
 * and the specialty is reached through it rather than through a second relation on the same columns.
 */
export const branchSpecialties = (branch_id: string) =>
  db.branchSpecialty.findMany({
    where: { branch_id },
    orderBy: { created_at: 'asc' },
    select: { specialty_id: true, assignment: { select: { specialty: { select: { id: true, slug: true, name: true, name_ar: true } } } } },
  });

export const branchExists = async (branch_id: string, organization_id: string): Promise<boolean> =>
  (await db.branch.count({ where: { id: branch_id, organization_id } })) > 0;

export const organizationSpecialtyIds = async (organization_id: string): Promise<string[]> =>
  (await db.organizationSpecialty.findMany({ where: { organization_id }, select: { specialty_id: true } })).map((row) => row.specialty_id);

/** Replaces the branch's set in one transaction. An empty list clears it, which is "inherit", not "offer nothing". */
export const replaceBranchSpecialties = (organization_id: string, branch_id: string, specialty_ids: string[]) =>
  db.$transaction(async (tx) => {
    await tx.branchSpecialty.deleteMany({ where: { branch_id } });
    if (specialty_ids.length > 0) {
      await tx.branchSpecialty.createMany({ data: specialty_ids.map((specialty_id) => ({ organization_id, branch_id, specialty_id })) });
    }
  });

/**
 * The specialty slugs a branch offers: its own set, or the organisation's when it has none (absent means inherit). The
 * organisation's set is read only in the inheriting case, so a branch that has its own set costs one query.
 */
export const offeredSpecialtySlugs = async (organization_id: string, branch_id: string): Promise<{ inherited: boolean; slugs: Set<string> }> => {
  const own = await branchSpecialties(branch_id);
  if (own.length > 0) return { inherited: false, slugs: new Set(own.map((row) => row.assignment.specialty.slug)) };
  const organisation = await db.organizationSpecialty.findMany({ where: { organization_id }, select: { specialty: { select: { slug: true } } } });
  return { inherited: true, slugs: new Set(organisation.map((row) => row.specialty.slug)) };
};
