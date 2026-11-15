import type { Prisma } from '@prisma/client';
import { AppError, notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as repo from './service.repository';
import { DEFAULT_SERVICES, type ServiceSeed } from './service.seed';
import { SERVICE_FIELDS } from './service.constants';
import { runAsOrganization } from '../../shared/request-context';
import { amount } from '../../shared/currency-context';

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
  category_id: s.category_id,
  category: s.category,
});

export const listServices = async (q: { status?: 'active' | 'inactive'; include_inactive?: boolean; category_id?: string; q?: string }, actor: Actor) => {
  const items = await repo.findMany({ branch_id: actor.branch_id, status: q.status, include_inactive: q.include_inactive === true, category_id: q.category_id, q: q.q });
  return { items: items.map(present) };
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
  for (const key of ['code', 'name_ar', 'description', 'specialty'] as const) if (key in data) out[key] = text(data[key]);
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

/** The default services a branch does not have yet (by name) are added; existing ones are never changed. Returns how
 * many were added. */
const seedBranchServicesIn = async (branch_id: string, organization_id: string, list: readonly ServiceSeed[] = DEFAULT_SERVICES): Promise<number> => {
  const have = await repo.findNamesOfBranch(branch_id);
  const missing = list.filter((s) => !have.has(s.name));
  if (missing.length > 0) await repo.createMany(missing.map((s) => ({ branch_id, organization_id, ...s })));
  return missing.length;
};

/** 028: seeds one branch's services as its organisation (row-level security). */
export const seedBranchServices = (branch_id: string, organization_id: string): Promise<number> =>
  runAsOrganization(organization_id, () => seedBranchServicesIn(branch_id, organization_id));

/** 038 (§27.1 DM3): a specialty module's starter services in every branch of the organisation (insert-only by name). */
export const seedOrganizationServiceList = (organization_id: string, list: readonly ServiceSeed[]): Promise<number> =>
  runAsOrganization(organization_id, async () => {
    let added = 0;
    for (const branch_id of await repo.findBranchIdsOf(organization_id)) added += await seedBranchServicesIn(branch_id, organization_id, list);
    return added;
  });

/**
 * Owner note 2026-11-12 (MVP §12 *Services*): a branch has its own price list, and a branch made after the clinic was set up used to start
 * empty. The services of `from_branch_id` the target branch does not have yet (by name, any status) are copied with their prices, categories
 * and kinds; the code is not copied (it is unique in the organisation); existing services are never touched. Runs inside the caller's
 * organisation context. Returns how many were added.
 */
export const copyPriceListIn = async (from_branch_id: string, to_branch_id: string, organization_id: string): Promise<number> => {
  const have = await repo.findNamesOfBranch(to_branch_id);
  const missing = (await repo.findCopyableOfBranch(from_branch_id)).filter((s) => !have.has(s.name));
  if (missing.length > 0) await repo.createMany(missing.map((s) => ({ ...s, branch_id: to_branch_id, organization_id })));
  return missing.length;
};

/** A new branch starts with the price list of the organisation's oldest branch that has one (none yet: nothing is copied). */
export const copyPriceListToNewBranch = async (to_branch_id: string, organization_id: string): Promise<number> => {
  const source = await repo.findPriceListSource(organization_id, to_branch_id);
  return source ? copyPriceListIn(source.id, to_branch_id, organization_id) : 0;
};
