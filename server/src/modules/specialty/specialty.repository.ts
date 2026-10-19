// 028: the global registry (body regions, specialties, their status history) and the organisation_specialties rows —
// cross-organisation by design (the console edits a clinic's specialties from outside it), so it uses the audited bypass
// client. No patient data.
import type { Prisma, SpecialtyStatus } from '@prisma/client';
import prisma from '../../config/db-bypass';
import db from '../../config/db';

// ---- body regions ----------------------------------------------------------------------------------------------------------

export const listRegions = () => prisma.bodyRegion.findMany({ orderBy: [{ sort_order: 'asc' }, { name: 'asc' }] });

export const findRegion = (id: string) => prisma.bodyRegion.findUnique({ where: { id } });

export const regionSlugTaken = async (slug: string, exceptId?: string): Promise<boolean> =>
  (await prisma.bodyRegion.count({ where: { slug, ...(exceptId ? { id: { not: exceptId } } : {}) } })) > 0;

export const createRegion = (data: Prisma.BodyRegionUncheckedCreateInput) => prisma.bodyRegion.create({ data });

export const updateRegion = (id: string, data: Prisma.BodyRegionUncheckedUpdateInput) => prisma.bodyRegion.update({ where: { id }, data });

/** 033 seed: sets the anchor only while it is still null (an operator's choice is never overwritten, even mid-run). */
export const fillRegionAnchor = (id: string, anchor_key: string) => prisma.bodyRegion.updateMany({ where: { id, anchor_key: null }, data: { anchor_key } });

// ---- specialties -----------------------------------------------------------------------------------------------------------

export const listSpecialties = () => prisma.specialty.findMany({ orderBy: [{ sort_order: 'asc' }, { name: 'asc' }] });

export const findSpecialty = (id: string) => prisma.specialty.findUnique({ where: { id } });

export const specialtySlugTaken = async (slug: string, exceptId?: string): Promise<boolean> =>
  (await prisma.specialty.count({ where: { slug, ...(exceptId ? { id: { not: exceptId } } : {}) } })) > 0;

export const createSpecialty = (data: Prisma.SpecialtyUncheckedCreateInput) => prisma.specialty.create({ data });

/** 033 seed: writes coverage only while the stored list is still empty (an operator's lines are never overwritten). */
export const fillCoverage = (id: string, coverage: unknown[]) =>
  prisma.specialty.updateMany({ where: { id, coverage: { equals: [] } }, data: { coverage: coverage as Prisma.InputJsonValue } });

export const updateSpecialty = (id: string, data: Prisma.SpecialtyUncheckedUpdateInput) => prisma.specialty.update({ where: { id }, data });

/** The new status and its history row together. */
export const changeStatus = (id: string, from: SpecialtyStatus, to: SpecialtyStatus, note: string, platform_admin_id: string) =>
  prisma.$transaction(async (tx) => {
    const specialty = await tx.specialty.update({ where: { id }, data: { status: to } });
    await tx.specialtyStatusChange.create({ data: { specialty_id: id, from_status: from, to_status: to, note, platform_admin_id } });
    return specialty;
  });

export const listStatusChanges = (specialty_id: string) =>
  prisma.specialtyStatusChange.findMany({ where: { specialty_id }, orderBy: { created_at: 'desc' }, take: 50 });

export const findManySpecialties = (ids: string[]) => prisma.specialty.findMany({ where: { id: { in: ids } } });

// ---- organisation specialties ----------------------------------------------------------------------------------------------

export const organizationExists = async (id: string): Promise<boolean> => (await prisma.organization.count({ where: { id } })) > 0;

export const organizationSpecialties = (organization_id: string) =>
  prisma.organizationSpecialty.findMany({
    where: { organization_id },
    orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
    select: { is_primary: true, specialty: { select: { id: true, slug: true, name: true, name_ar: true, status: true } } },
  });

/** Replaces the organisation's set in one transaction (the partial unique index allows one primary at a time). */
export const replaceOrganizationSpecialties = (organization_id: string, items: { specialty_id: string; is_primary: boolean }[]) =>
  prisma.$transaction(async (tx) => {
    await tx.organizationSpecialty.deleteMany({ where: { organization_id } });
    await tx.organizationSpecialty.createMany({ data: items.map((i) => ({ organization_id, specialty_id: i.specialty_id, is_primary: i.is_primary })) });
  });

export const findBySlug = (slug: string) => prisma.specialty.findUnique({ where: { slug }, select: { id: true, coverage: true } });

/** The signed-in clinic's own rows — the application client, so the tenant policy applies. */
export const mine = (organization_id: string) =>
  db.organizationSpecialty.findMany({
    where: { organization_id },
    orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
    select: { is_primary: true, specialty: { select: { id: true, slug: true, name: true, name_ar: true } } },
  });

export const findRegionBySlug = (slug: string) => prisma.bodyRegion.findUnique({ where: { slug }, select: { id: true, anchor_key: true } });

export const recordSeededStatus = (specialty_id: string, to_status: SpecialtyStatus) =>
  prisma.specialtyStatusChange.create({ data: { specialty_id, from_status: null, to_status, note: 'Seeded starter registry', platform_admin_id: null } });
