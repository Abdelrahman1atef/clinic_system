import type { BodyRegion, OrganizationType, Specialty, SpecialtyStatus } from '@prisma/client';
import { MODULE_KEYS, moduleByKey } from '../../config/modules';
import { AppError, notFound } from '../../shared/errors';
import { invalidatePublicCatalog } from '../../shared/cache';
import { runSpecialtySeeders } from '../../shared/specialty-seeders';
import * as entitlementService from '../entitlement/entitlement.service';
import { ASSIGNABLE_STATUSES, COVERAGE_KEYS, MODULE_BACKED_STATUSES } from './specialty.constants';
import * as repo from './specialty.repository';
import * as auditService from '../audit/audit.service';

/**
 * 028 US11 (MVP v1.23 §26 G1–G4, G7, FR-045–FR-050): the operator's registry of body regions and specialties, a status
 * for each (changed only through `changeStatus`, with a note and a history row), the rule that *available* / *partial*
 * need existing module keys, a start-up consistency check that flags without changing data, and the specialties of a
 * clinic (at least one, exactly one primary, only available / partial / beta) which bust the entitlement cache.
 */
export interface RegionInput {
  slug: string; name: string; name_ar: string; parent_id?: string | null; anchor_key?: string | null; sort_order?: number;
}
export type RegionPatch = Partial<Omit<RegionInput, 'slug'>>;

export interface SpecialtyInput {
  slug: string; name: string; name_ar: string; parent_id?: string | null; body_region_ids?: string[]; module_keys?: string[];
  summary?: string; summary_ar?: string; coverage?: unknown[]; is_featured?: boolean; sort_order?: number; notes?: string | null;
  fit_rating?: number | null; market_rating?: number | null; risk_rating?: number | null;
}
export type SpecialtyPatch = Partial<Omit<SpecialtyInput, 'slug'>>;

export interface AssignmentInput {
  specialty_id: string;
  is_primary: boolean;
}

/**
 * 033 (MVP v1.28 §26 G28): an included keyed coverage line promises its module, so when that module belongs to a specialty
 * (the dental chart, perio…) the specialty must carry it — the public site never shows a card the clinic would not get.
 */
const checkCoverage = (coverage: unknown[] | undefined, moduleKeys: readonly string[]) => {
  const missing = (coverage ?? []).some((c) => {
    const line = c as { key?: unknown; included?: unknown };
    if (line.included !== true || typeof line.key !== 'string') return false;
    const module = moduleByKey(COVERAGE_KEYS[line.key] ?? '');
    return module !== undefined && module.specialty !== 'core' && !moduleKeys.includes(module.key);
  });
  if (missing) throw new AppError(400, 'errors.validation_error', [{ field: 'coverage', key: 'errors.coverage_module_missing' }]);
};

const slugTaken = () => new AppError(409, 'errors.slug_taken', [{ field: 'slug', key: 'errors.slug_taken' }]);

const isInconsistent = (s: Pick<Specialty, 'status' | 'module_keys'>): boolean =>
  s.module_keys.some((k) => !MODULE_KEYS.includes(k)) || (MODULE_BACKED_STATUSES.includes(s.status) && s.module_keys.length === 0);

const presentSpecialty = (s: Specialty) => ({
  id: s.id,
  slug: s.slug,
  name: s.name,
  name_ar: s.name_ar,
  parent_id: s.parent_id,
  body_region_ids: s.body_region_ids,
  status: s.status,
  module_keys: s.module_keys,
  summary: s.summary,
  summary_ar: s.summary_ar,
  coverage: s.coverage,
  is_featured: s.is_featured,
  sort_order: s.sort_order,
  notes: s.notes,
  fit_rating: s.fit_rating,
  market_rating: s.market_rating,
  risk_rating: s.risk_rating,
  inconsistent: isInconsistent(s),
  updated_at: s.updated_at,
});

const presentRegion = (r: BodyRegion) => ({
  id: r.id, slug: r.slug, name: r.name, name_ar: r.name_ar, parent_id: r.parent_id, anchor_key: r.anchor_key, sort_order: r.sort_order,
});

const tree = <T extends { id: string; parent_id: string | null }>(rows: T[]): (T & { children: unknown[] })[] => {
  const nodes = new Map(rows.map((r) => [r.id, { ...r, children: [] as unknown[] }]));
  const roots: (T & { children: unknown[] })[] = [];
  for (const node of nodes.values()) {
    const parent = node.parent_id ? nodes.get(node.parent_id) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
};

// ---- body regions ----------------------------------------------------------------------------------------------------------

export const listRegions = async () => tree((await repo.listRegions()).map(presentRegion));

const checkRegionParent = async (parentId: string | null | undefined, selfId?: string) => {
  if (!parentId) return;
  if (parentId === selfId || !(await repo.findRegion(parentId))) throw new AppError(422, 'errors.validation_error', [{ field: 'parent_id', key: 'validation.invalid_value' }]);
};

export const createRegion = async (input: RegionInput) => {
  if (await repo.regionSlugTaken(input.slug)) throw slugTaken();
  await checkRegionParent(input.parent_id);
  const row = await repo.createRegion({ ...input, parent_id: input.parent_id ?? null });
  await invalidatePublicCatalog();
  return presentRegion(row);
};

export const updateRegion = async (id: string, patch: RegionPatch) => {
  if (!(await repo.findRegion(id))) throw notFound('errors.body_region_not_found');
  await checkRegionParent(patch.parent_id, id);
  const row = await repo.updateRegion(id, patch);
  await invalidatePublicCatalog();
  return presentRegion(row);
};

// ---- specialties -----------------------------------------------------------------------------------------------------------

export const listSpecialties = async () => tree((await repo.listSpecialties()).map(presentSpecialty));

/** Slugs of the specialties whose module keys do not match the module registry (logged at start-up, shown flagged in the console). */
export const inconsistentSlugs = async (): Promise<string[]> =>
  (await repo.listSpecialties()).filter(isInconsistent).map((s) => s.slug).sort();

const checkSpecialtyParent = async (parentId: string | null | undefined, selfId?: string) => {
  if (!parentId) return;
  if (parentId === selfId || !(await repo.findSpecialty(parentId))) throw new AppError(422, 'errors.validation_error', [{ field: 'parent_id', key: 'validation.invalid_value' }]);
};

export const createSpecialty = async (input: SpecialtyInput) => {
  if (await repo.specialtySlugTaken(input.slug)) throw slugTaken();
  await checkSpecialtyParent(input.parent_id);
  checkCoverage(input.coverage, input.module_keys ?? []);
  const row = await repo.createSpecialty({ ...input, parent_id: input.parent_id ?? null, coverage: (input.coverage ?? []) as never });
  await invalidatePublicCatalog();
  return presentSpecialty(row);
};

export const updateSpecialty = async (id: string, patch: SpecialtyPatch) => {
  const current = await repo.findSpecialty(id);
  if (!current) throw notFound('errors.specialty_not_found');
  await checkSpecialtyParent(patch.parent_id, id);
  const { coverage, ...rest } = patch;
  checkCoverage(coverage ?? (current.coverage as unknown[]), patch.module_keys ?? current.module_keys);
  const row = await repo.updateSpecialty(id, { ...rest, ...(coverage ? { coverage: coverage as never } : {}) });
  await invalidatePublicCatalog();
  return presentSpecialty(row);
};

/** G1: *available* / *partial* need at least one module key and every key must exist; the change is noted and recorded. */
export const changeStatus = async (id: string, to: SpecialtyStatus, note: string, adminId: string) => {
  const current = await repo.findSpecialty(id);
  if (!current) throw notFound('errors.specialty_not_found');
  if (MODULE_BACKED_STATUSES.includes(to) && isInconsistent({ status: to, module_keys: current.module_keys })) {
    throw new AppError(422, 'errors.specialty_modules_missing', { code: 'specialty_modules_missing' });
  }
  const row = await repo.changeStatus(id, current.status, to, note, adminId);
  // A clinic's modules follow its specialties' keys, so a status change can move them.
  await entitlementService.bustAll();
  await invalidatePublicCatalog();
  return { specialty: presentSpecialty(row), changes: { before: { status: current.status }, after: { status: to, note } } };
};

export const statusHistory = async (id: string) => {
  if (!(await repo.findSpecialty(id))) throw notFound('errors.specialty_not_found');
  return repo.listStatusChanges(id);
};

// ---- a clinic's specialties ------------------------------------------------------------------------------------------------

const presentAssignment = (rows: Awaited<ReturnType<typeof repo.organizationSpecialties>>) =>
  rows.map((r) => ({ id: r.specialty.id, slug: r.specialty.slug, name: r.specialty.name, name_ar: r.specialty.name_ar, status: r.specialty.status, is_primary: r.is_primary }));

const checkAssignment = async (items: AssignmentInput[], alreadyAssigned: Set<string> = new Set()) => {
  const ids = items.map((i) => i.specialty_id);
  if (items.length < 1 || new Set(ids).size !== ids.length || items.filter((i) => i.is_primary).length !== 1) {
    throw new AppError(422, 'errors.validation_error', [{ field: 'specialties', key: 'validation.invalid_value' }]);
  }
  const found = await repo.findManySpecialties(ids);
  if (found.length !== ids.length) throw notFound('errors.specialty_not_found');
  // A specialty the clinic already holds can stay even if its status moved on; a new one must be usable.
  if (found.some((s) => !ASSIGNABLE_STATUSES.includes(s.status) && !alreadyAssigned.has(s.id))) {
    throw new AppError(422, 'errors.specialty_not_assignable', { code: 'specialty_not_assignable' });
  }
};

export const forOrganization = async (organizationId: string) => presentAssignment(await repo.organizationSpecialties(organizationId));

/** `PUT /tenants/:id/specialties`: replaces the set; the entitlement cache of the clinic is cleared. */
export const setForOrganization = async (organizationId: string, items: AssignmentInput[]) => {
  if (!(await repo.organizationExists(organizationId))) throw notFound('errors.organization_not_found');
  const before = presentAssignment(await repo.organizationSpecialties(organizationId));
  await checkAssignment(items, new Set(before.map((b) => b.id)));
  await repo.replaceOrganizationSpecialties(organizationId, items);
  await entitlementService.bust(organizationId);
  const after = presentAssignment(await repo.organizationSpecialties(organizationId));
  // 038 (§27.1 DM3): a specialty just gained brings its starter content (insert-only — a second save adds nothing).
  await runSpecialtySeeders(organizationId, after.map((a) => a.slug));
  return { specialties: after, changes: { before: before.map((b) => ({ slug: b.slug, is_primary: b.is_primary })), after: after.map((a) => ({ slug: a.slug, is_primary: a.is_primary })) } };
};

/** The operator's choice, or Dentistry for a dental clinic; checked before the clinic is created. */
export const resolveInitial = async (type: OrganizationType, chosen?: AssignmentInput[]): Promise<AssignmentInput[]> => {
  if (chosen && chosen.length > 0) {
    await checkAssignment(chosen);
    return chosen;
  }
  if (type !== 'dental_clinic') return [];
  const dentistry = await repo.findBySlug('dentistry');
  return dentistry ? [{ specialty_id: dentistry.id, is_primary: true }] : [];
};

/** The specialty the setup chose, by slug (`bootstrap`'s `--specialty`). An unknown slug answers null, so the caller
 * refuses it before anything is written. */
export const bySlug = async (slug: string) => repo.findBySlug(slug);

/** Written once, right after the clinic row (the all-or-nothing purge removes it with the rest). */
export const assignInitial = async (organizationId: string, items: AssignmentInput[]) => {
  if (items.length === 0) return;
  await repo.replaceOrganizationSpecialties(organizationId, items);
  await entitlementService.bust(organizationId);
};

/** 038 (§27.1 DM3): runs the starter-content seeders of every specialty the organisation holds (insert-only). */
export const seedHeldSpecialties = async (organizationId: string): Promise<void> => {
  const held = await repo.organizationSpecialties(organizationId);
  await runSpecialtySeeders(organizationId, held.map((h) => h.specialty.slug));
};

/** `GET /specialties/mine`: the signed-in clinic's own specialties, primary first. */
export const mine = async (organizationId: string) =>
  (await repo.mine(organizationId)).map((r) => ({ id: r.specialty.id, slug: r.specialty.slug, name: r.specialty.name, name_ar: r.specialty.name_ar, is_primary: r.is_primary }));

// ---- 031 (MVP v1.26 §26 G14): the public registry snapshot ---------------------------------------------------------------

/**
 * The regions and every specialty not *declined*, flat, with slugs for parents, children and region membership — only
 * what a visitor may see (no module keys, notes or ratings). The public module adds the request counts and caches it.
 */
export const publicRegistry = async () => {
  const [regions, specialties] = await Promise.all([repo.listRegions(), repo.listSpecialties()]);
  const regionSlug = new Map(regions.map((r) => [r.id, r.slug]));
  const visible = specialties.filter((s) => s.status !== 'declined');
  const specialtySlug = new Map(visible.map((s) => [s.id, s.slug]));
  return {
    regions: regions.map((r) => ({
      slug: r.slug,
      name: r.name,
      name_ar: r.name_ar,
      anchor_key: r.anchor_key,
      parent: r.parent_id ? (regionSlug.get(r.parent_id) ?? null) : null,
      sort_order: r.sort_order,
      specialties: visible.filter((s) => s.body_region_ids.includes(r.id)).map((s) => s.slug),
    })),
    specialties: visible.map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      name_ar: s.name_ar,
      status: s.status,
      parent: s.parent_id ? (specialtySlug.get(s.parent_id) ?? null) : null,
      children: visible.filter((c) => c.parent_id === s.id).map((c) => c.slug),
      summary: s.summary,
      summary_ar: s.summary_ar,
      coverage: Array.isArray(s.coverage) ? s.coverage : [],
      is_featured: s.is_featured,
      sort_order: s.sort_order,
    })),
  };
};

/** 031: a registry specialty's id by slug for a public form (`null` when unknown or declined). */
export const publicIdOfSlug = async (slug: string): Promise<{ id: string; status: string } | null> => {
  const found = (await repo.listSpecialties()).find((s) => s.slug === slug);
  return found && found.status !== 'declined' ? { id: found.id, status: found.status } : null;
};

/** 031 (research R11): Dentistry or one of its sub-specialties — a sign-up with it becomes a dental clinic. */
export const isDental = async (specialtyId: string): Promise<boolean> => {
  const all = await repo.listSpecialties();
  const byId = new Map(all.map((s) => [s.id, s]));
  let current = byId.get(specialtyId);
  while (current) {
    if (current.slug === 'dentistry') return true;
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }
  return false;
};

// ---- 079 WP-12 T079-01: a branch's own subset ---------------------------------------------------------------------------

/** What the audit entry needs from the request - the same shape the other services take. */
export interface RequestMeta { ip_address: string | null; user_agent: string | null }

const BRANCH_SPECIALTY_ENTITY = 'branch_specialty';

const specialtyView = (s: { id: string; slug: string; name: string; name_ar: string }) =>
  ({ id: s.id, slug: s.slug, name: s.name, name_ar: s.name_ar });

/**
 * What a branch offers, and why. `inherited` is the whole rule in one flag: a branch with no rows of its own offers the
 * organisation's set, so a clinic that never touches this feature reads exactly what it read before it existed.
 */
export const branchAssignments = async (organizationId: string, branchId: string) => {
  if (!(await repo.branchExists(branchId, organizationId))) throw notFound('errors.branch_not_found');
  const [own, organisation] = await Promise.all([repo.branchSpecialties(branchId), repo.mine(organizationId)]);
  const inherited = own.length === 0;
  const offered = inherited ? organisation.map((row) => row.specialty) : own.map((row) => row.assignment.specialty);
  return {
    branch_id: branchId,
    inherited,
    offered: offered.map(specialtyView),
    organisation: organisation.map((row) => ({ ...specialtyView(row.specialty), is_primary: row.is_primary })),
  };
};

/**
 * The slugs a branch offers, for another module that has to answer "is this offered here?" - the service list does, once per
 * request. It is a public function on the owning module rather than a reach into the repository: the query stays where the
 * specialty owns it, and the caller cannot build its own version of the rule.
 */
export const offeredSlugs = async (organizationId: string, branchId: string): Promise<Set<string>> =>
  (await repo.offeredSpecialtySlugs(organizationId, branchId)).slugs;

/**
 * Sets the branch's set. The subset is refused here in a sentence a caller can read, and again by the composite foreign key
 * if this check were ever bypassed - the service check is the readable refusal, the key is the guarantee.
 *
 * An empty list clears the branch's rows, which puts it back to inheriting the organisation's set; there is no "offer
 * nothing" state, because a branch that offered nothing would be a branch nobody could use.
 */
export const setBranchAssignments = async (
  organizationId: string,
  branchId: string,
  specialtyIds: string[],
  actor: { id: string; organization_id: string },
  meta: RequestMeta
) => {
  if (!(await repo.branchExists(branchId, organizationId))) throw notFound('errors.branch_not_found');
  const wanted = [...new Set(specialtyIds)];
  const held = new Set(await repo.organizationSpecialtyIds(organizationId));
  const notHeld = wanted.filter((id) => !held.has(id));
  if (notHeld.length > 0) {
    throw new AppError(422, 'errors.branch_specialty_not_assigned', [{ field: 'specialty_ids', key: 'errors.branch_specialty_not_assigned' }]);
  }
  const before = (await repo.branchSpecialties(branchId)).map((row) => row.assignment.specialty.slug).sort();
  await repo.replaceBranchSpecialties(organizationId, branchId, wanted);
  const after = await branchAssignments(organizationId, branchId);
  await auditService.record({
    organization_id: organizationId,
    branch_id: branchId,
    user_id: actor.id,
    action: 'update',
    entity_type: BRANCH_SPECIALTY_ENTITY,
    entity_id: branchId,
    description: auditService.describe('update', BRANCH_SPECIALTY_ENTITY, branchId),
    changes: {
      specialties: { before: before.join(','), after: after.offered.map((s) => s.slug).sort().join(',') },
      inherited: { before: before.length === 0, after: after.inherited },
    },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return after;
};
