import type { Prisma } from '@prisma/client';
import { AppError, notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as repo from './service.repository';
import { DEFAULT_SERVICES, type ServiceSeed } from './service.seed';
import { SERVICE_FIELDS } from './service.constants';
import { runAsOrganization } from '../../shared/request-context';
import { amount } from '../../shared/currency-context';
import * as serviceCategoryService from '../service-category/service-category.service';
import * as specialtyRepo from '../specialty/specialty.repository';
import { DENTAL_CATALOGUE, DENTAL_CATEGORIES, dentalDefaultPrice, dentalPreparedPrice, dentalReferencePrice } from './dental-catalogue.seed';

export interface Actor {
  branch_id: string;
  organization_id: string;
}

type ServiceRow = NonNullable<Awaited<ReturnType<typeof repo.findById>>>;

/** 022: the price list row — money as a 2-decimal string, the category inline. */
export const present = (s: ServiceRow) => ({
  id: s.id,
  code: s.code,
  name: s.name,
  name_ar: s.name_ar,
  description: s.description,
  specialty: s.specialty,
  duration: s.duration,
  default_price: amount(s.default_price),
  status: s.status,
  line_kind: s.line_kind,
  vat_exempt: s.vat_exempt,
  dental_kind: s.dental_kind ?? null,
  exclusive_group: s.exclusive_group ?? null,
  category_id: s.category_id,
  category: s.category,
});

export const listServices = async (q: { status?: 'active' | 'inactive'; include_inactive?: boolean; category_id?: string; q?: string }, actor: Actor) => {
  const [items, codedServices, offered] = await Promise.all([
    repo.findMany({ branch_id: actor.branch_id, status: q.status, include_inactive: q.include_inactive === true, category_id: q.category_id }),
    repo.findCodedNamesOfOrganization(actor.organization_id),
    // 079 WP-12 T079-01: what this branch offers. A service naming a specialty the branch does not offer stays in the list -
    // its price and its history stay readable - and says so, which is the difference between filtering and hiding.
    specialtyRepo.offeredSpecialtySlugs(actor.organization_id, actor.branch_id),
  ]);
  const codeByName = new Map<string, string>();
  for (const service of codedServices) {
    const key = normalizedServiceName(service.name);
    if (service.code && !codeByName.has(key)) codeByName.set(key, service.code);
  }
  const needle = normalizedServiceName(q.q ?? '');
  const listed = items.map((service) => {
    const catalogue_code = service.code ?? codeByName.get(normalizedServiceName(service.name)) ?? null;
    const isOffered = service.specialty === null || offered.slugs.has(service.specialty);
    return { ...present(service), catalogue_code, offered: isOffered };
  });
  const filtered = needle
    ? listed.filter((service) => [service.name, service.name_ar, service.code, service.catalogue_code]
        .some((value) => normalizedServiceName(value ?? '').includes(needle)))
    : listed;
  return { items: filtered };
};

const codeTaken = () => new AppError(409, 'service.code_taken', [{ field: 'code', key: 'service.code_taken' }]);
const isUniqueViolation = (error: unknown) => !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'P2002';

const guardUnique = async <T>(write: () => Promise<T>): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    if (isUniqueViolation(error)) throw codeTaken();
    throw error;
  }
};

const text = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/** Fields of a body as column values: empty text is null, the code and the category are checked. */
const columns = async (body: Record<string, unknown>, organization_id: string, excludeId?: string) => {
  const data = pick(body, SERVICE_FIELDS) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...data };
  for (const key of ['code', 'name_ar', 'description', 'specialty', 'exclusive_group'] as const) if (key in data) out[key] = text(data[key]);
  if ('name' in data) out.name = String(data.name).trim();
  if ('code' in data && out.code) {
    if (await repo.findByCode(organization_id, out.code as string, excludeId)) throw codeTaken();
  }
  if ('category_id' in data && data.category_id) {
    if (!(await repo.categoryInOrganization(data.category_id as string, organization_id))) {
      throw new AppError(422, 'service.category_not_found', [{ field: 'category_id', key: 'service.category_not_found' }]);
    }
  }
  return out;
};

export const getService = async (id: string, organization_id: string): Promise<ServiceRow> => {
  const service = await repo.findById(id, organization_id);
  if (!service) throw notFound('errors.service_not_found');
  return service;
};

/** `POST /services` (Services Write): the service belongs to the caller's branch; the code is unique in the organisation. */
export const createService = async (body: Record<string, unknown>, actor: Required<Actor>) => {
  const data = await columns(body, actor.organization_id);
  return present(await guardUnique(() => repo.create({ ...(data as Prisma.ServiceUncheckedCreateInput), branch_id: actor.branch_id, organization_id: actor.organization_id })));
};

export const updateService = async (id: string, body: Record<string, unknown>, organization_id: string) => {
  await getService(id, organization_id);
  const data = await columns(body, organization_id, id);
  return present(await guardUnique(() => repo.update(id, data as Prisma.ServiceUncheckedUpdateInput)));
};

/** `DELETE /services/:id`: a service is never deleted — it becomes inactive and keeps its history. */
export const deactivateService = async (id: string, organization_id: string) => {
  await getService(id, organization_id);
  return present(await repo.update(id, { status: 'inactive' }));
};

/** What one branch's seeding did. Provisioning and `bootstrap` only need `added`; a command an operator runs by hand
 * reports the rest, so "nothing was there" and "everything was already there" are different answers (owner report
 * 2026-12-23). */
export interface BranchServiceSeedSummary {
  /** Rows this run created. */
  added: number;
  /** Entries the branch already had: by name or alias, by source code, or by the source-name note an earlier run wrote. */
  present: number;
  /** Entries found under an English name the clinic chose. They are left alone rather than added a second time. */
  renamed: { seed: string; kept: string; code: string | null }[];
}

/** Add missing defaults by English name and fill only missing Arabic labels on matching rows. Prices, statuses,
 * categories, and non-empty clinic-edited names remain untouched. */
const normalizedServiceName = (name: string) => name.trim().toLocaleLowerCase('en').replace(/\s+/g, ' ');

const seedBranchServicesIn = async (
  branch_id: string,
  organization_id: string,
  list: readonly ServiceSeed[] = DEFAULT_SERVICES,
  includeDentalCatalogue = false,
): Promise<BranchServiceSeedSummary> => {
  let existing = await repo.findSeedCandidatesOfBranch(branch_id);
  const byName = new Set(existing.map((row) => row.name));
  const missingDefaults = list.filter((seed) => !byName.has(seed.name));
  if (missingDefaults.length) {
    await repo.createMany(missingDefaults.map((seed) => ({ branch_id, organization_id, ...seed })));
  }
  const summary: BranchServiceSeedSummary = { added: missingDefaults.length, present: list.length - missingDefaults.length, renamed: [] };
  if (!includeDentalCatalogue) return summary;

  const categoryIds = await serviceCategoryService.seedDentalCategories(organization_id, DENTAL_CATEGORIES);
  const currency = await repo.findOrganizationCurrency(organization_id);
  const useSarReferencePrices = currency?.toUpperCase() === 'SAR';
  // Owner instruction 2026-12-24: the catalogue ships prepared Egyptian starting prices, to be reviewed and adjusted by
  // the clinic rather than filled in by hand before the price list is usable. A clinic billing in EGP gets those; a
  // clinic in any other currency still gets its own prices to set, because a prepared EGP number is not a price there.
  const usePreparedEgpPrices = currency?.toUpperCase() === 'EGP';
  const usedCodes = await repo.findCodesOfOrganization(organization_id);
  existing = await repo.findSeedCandidatesOfBranch(branch_id);
  const claimed = new Set<string>();

  for (const seed of DENTAL_CATALOGUE) {
    const candidates = new Set([seed.name, ...(seed.aliases ?? [])].map(normalizedServiceName));
    const named = existing.find((candidate) => !claimed.has(candidate.id) && candidates.has(normalizedServiceName(candidate.name)));
    // Owner report 2026-12-23: a clinic renames a service it sells differently. Matching by name alone made that row look
    // missing and put the catalogue's own name back beside it, so a second run produced two rows for one entry. The
    // source code, or the note an earlier run wrote, still names the entry under the clinic's chosen name.
    const byCode = seed.code === null
      ? undefined
      : existing.find((candidate) => !claimed.has(candidate.id) && candidate.code === seed.code);
    const sourceNameMarker = `Source catalogue name: ${seed.name} / ${seed.name_ar}.`;
    const byNote = named || byCode
      ? undefined
      : existing.find((candidate) => !claimed.has(candidate.id) && (candidate.description ?? '').includes(sourceNameMarker));
    const row = named ?? byCode ?? byNote;
    if (row && !named) summary.renamed.push({ seed: seed.name, kept: row.name, code: row.code });
    const categoryId = categoryIds.get(seed.category.toLowerCase());
    if (!categoryId) throw new AppError(500, 'service.category_not_found');
    const referenceRange = dentalReferencePrice(seed.price);
    const preparedPrice = usePreparedEgpPrices ? dentalPreparedPrice(seed) : null;
    const referenceTextEn = preparedPrice !== null
      ? `Prepared starting price: ${preparedPrice} EGP. A starting price prepared for review, not approved pricing - adjust it before it is quoted.${referenceRange ? ` Source reference: ${referenceRange}.` : ''}`
      : referenceRange
        ? `Approximate source reference: ${referenceRange}. ${useSarReferencePrices ? 'Editable default uses the range midpoint.' : 'Set the local price before activation.'}`
        : 'No source price was supplied. Set a clinic price before activation.';
    const referenceTextAr = preparedPrice !== null
      ? `سعر بداية مُجهَّز: ${preparedPrice} جنيهًا مصريًا. سعر بداية أُعد للمراجعة وليس تسعيرًا معتمدًا - يُعدَّل قبل الاستشهاد به للمريض.${referenceRange ? ` السعر التقريبي في المصدر: ${referenceRange}.` : ''}`
      : referenceRange
        ? `السعر التقريبي في المصدر: ${referenceRange}. ${useSarReferencePrices ? 'السعر الافتراضي القابل للتعديل هو منتصف النطاق.' : 'يُحدد السعر المحلي قبل التفعيل.'}`
        : 'لم يرد سعر في المصدر. يُحدد سعر العيادة قبل التفعيل.';
    const sourceNameNote = `Source catalogue name: ${seed.name} / ${seed.name_ar}. ${seed.code ? `Source code: ${seed.code}. ` : ''}${referenceTextEn}\nاسم الخدمة في القائمة: ${seed.name} / ${seed.name_ar}. ${seed.code ? `كود المصدر: ${seed.code}. ` : ''}${referenceTextAr}`;

    if (row) {
      claimed.add(row.id);
      summary.present += 1;
      if (!row.name_ar?.trim()) await repo.fillMissingArabicName(row.id, branch_id, seed.name_ar);
      if (!row.category_id) await repo.fillMissingCategory(row.id, branch_id, categoryId);
      if (seed.exclusive_group && !row.exclusive_group) await repo.fillMissingExclusiveGroup(row.id, branch_id, seed.exclusive_group);
      if (seed.code && !row.code && !usedCodes.has(seed.code)) {
        const result = await repo.fillMissingCode(row.id, branch_id, seed.code);
        if (result.count) usedCodes.add(seed.code);
      }
      await repo.fillMissingDescription(row.id, branch_id, sourceNameNote);
      continue;
    }

    const description = seed.review
      ? `${seed.review.en}\n${seed.review.ar}\n${referenceTextEn}\n${referenceTextAr}`
      : `${referenceTextEn}\n${referenceTextAr}`;
    const code = seed.code && !usedCodes.has(seed.code) ? seed.code : null;
    const default_price = useSarReferencePrices
      ? dentalDefaultPrice(seed)
      : preparedPrice !== null
        ? preparedPrice
        : 0;
    // An entry whose own scope is unresolved stays inactive whatever its price: a prepared number does not answer the
    // question its `review` note asks, and a service nobody can bill correctly is worse than one that is not listed.
    const status = ((useSarReferencePrices && seed.price) || preparedPrice !== null) && !seed.review ? 'active' : 'inactive';
    await repo.createMany([{
      branch_id,
      organization_id,
      name: seed.name,
      name_ar: seed.name_ar,
      code,
      category_id: categoryId,
      description,
      default_price,
      duration: seed.duration ?? 30,
      exclusive_group: seed.exclusive_group ?? null,
      status,
    }]);
    summary.added += 1;
    if (code) usedCodes.add(code);
  }
  return summary;
};

/** 028: seeds one branch's services as its organisation (row-level security). */
export const seedBranchServicesReport = (branch_id: string, organization_id: string): Promise<BranchServiceSeedSummary> =>
  runAsOrganization(organization_id, async () => {
    const includeDentalCatalogue = (await repo.findOrganizationType(organization_id)) === 'dental_clinic';
    return seedBranchServicesIn(branch_id, organization_id, DEFAULT_SERVICES, includeDentalCatalogue);
  });

/** How many services the seeding added. The command that reports to an operator uses `seedBranchServicesReport`. */
export const seedBranchServices = async (branch_id: string, organization_id: string): Promise<number> =>
  (await seedBranchServicesReport(branch_id, organization_id)).added;

/** 038 (§27.1 DM3): a specialty module's starter services in every branch of the organisation (insert-only by name). */
export const seedOrganizationServiceList = (organization_id: string, list: readonly ServiceSeed[]): Promise<number> =>
  runAsOrganization(organization_id, async () => {
    let added = 0;
    for (const branch_id of await repo.findBranchIdsOf(organization_id)) added += (await seedBranchServicesIn(branch_id, organization_id, list)).added;
    return added;
  });

/**
 * Owner note 2026-11-12 (MVP §12 *Services*): a branch has its own price list, and a branch made after the clinic was set up used to start
 * empty. The services of `from_branch_id` the target branch does not have yet (by name, any status) are copied with their prices, categories
 * and kinds; the code is not copied (it is unique in the organisation); existing services are never touched. Runs inside the caller's
 * organisation context. Returns how many were added.
 */
export const copyPriceListIn = (from_branch_id: string, to_branch_id: string, organization_id: string): Promise<number> =>
  repo.copyPriceList(from_branch_id, to_branch_id, organization_id);

/** A new branch starts with the price list of the organisation's oldest branch that has one (none yet: nothing is copied). */
export const copyPriceListToNewBranch = async (
  to_branch_id: string, organization_id: string, tx: Prisma.TransactionClient
): Promise<number> => {
  const source = await repo.findPriceListSource(organization_id, to_branch_id, tx);
  return source ? repo.copyPriceListWithin(tx, source.id, to_branch_id, organization_id) : 0;
};

/** 527: releases the Prisma pool, so the one-shot seeding command's process can end instead of waiting on an idle engine.
 * The CLI calls this rather than importing the client (layering: Prisma values only from approved layers). */
export const disconnect = (): Promise<void> => repo.disconnect();
