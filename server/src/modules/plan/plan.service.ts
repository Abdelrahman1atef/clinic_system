import i18next from 'i18next';
import type { Plan, PlanStatus } from '@prisma/client';
import { AppError, conflict, notFound } from '../../shared/errors';
import { invalidatePublicCatalog } from '../../shared/cache';
import { MODULES, SUB_FEATURES, isFeatureKey } from '../../config/modules';
import * as entitlementService from '../entitlement/entitlement.service';
import * as repo from './plan.repository';
import { LIMIT_KEYS, type PlanLimits } from './plan.constants';

/**
 * 028 (MVP v1.23 §25 P34, FR-014–FR-016): the plan catalogue the operator manages. A plan is a name, prices (placeholders
 * until the owner sets them — decision D4), five limits (a whole number or `null` = unlimited) and a list of module keys.
 * Editing is optimistic (`updated_at` must match), the code never changes, a plan that was ever assigned cannot be deleted
 * (retire it instead), and every change that can alter what a clinic may use clears the entitlement cache.
 */

/** Every key present, a missing one meaning unlimited. */
export const normalizeLimits = (raw: Record<string, unknown> | undefined): PlanLimits =>
  Object.fromEntries(LIMIT_KEYS.map((key) => [key, raw && typeof raw[key] === 'number' ? (raw[key] as number) : null])) as unknown as PlanLimits;

const present = (plan: Plan & { tenants_count?: number }) => ({ ...plan, price_monthly: Number(plan.price_monthly), price_yearly: Number(plan.price_yearly) });

/** The module registry for the plan editor's checklist. */
export const modules = () => {
  const en = i18next.getFixedT('en') as unknown as (key: string) => string;
  const ar = i18next.getFixedT('ar') as unknown as (key: string) => string;
  return MODULES.map((m) => ({
    key: m.key,
    name: en(m.name_key),
    name_ar: ar(m.name_key),
    kind: m.kind,
    specialty: m.specialty,
    resources: m.resources,
    sub_features: SUB_FEATURES.filter((f) => f.startsWith(`${m.key}.`)),
  }));
};

const assertKnownModules = (keys: string[]) => {
  const unknown = keys.find((key) => !isFeatureKey(key));
  if (unknown) throw new AppError(422, 'errors.unknown_module', undefined, { key: unknown });
};

const mustFind = async (id: string): Promise<Plan> => {
  const plan = await repo.findById(id);
  if (!plan) throw notFound('errors.plan_not_found');
  return plan;
};

export const list = async (status?: PlanStatus) => (await repo.findAll(status)).map(present);

export interface PlanInput {
  code: string;
  name: string;
  name_ar: string;
  price_monthly: number;
  price_yearly: number;
  limits?: Record<string, unknown>;
  module_keys: string[];
  is_public?: boolean;
  sort_order?: number;
}

export const create = async (input: PlanInput, adminId: string) => {
  assertKnownModules(input.module_keys);
  if (await repo.codeTaken(input.code)) throw conflict('errors.plan_code_taken');
  const plan = await repo.create(
    {
      code: input.code, name: input.name, name_ar: input.name_ar, price_monthly: input.price_monthly, price_yearly: input.price_yearly,
      limits: normalizeLimits(input.limits) as never, module_keys: [...new Set(input.module_keys)], is_public: input.is_public ?? false, sort_order: input.sort_order ?? 0,
    },
    adminId
  );
  await invalidatePublicCatalog();
  return present(plan);
};

export type PlanPatch = Partial<Omit<PlanInput, 'code'>> & { updated_at: Date };

export const update = async (id: string, patch: PlanPatch) => {
  const current = await mustFind(id);
  if (patch.module_keys) assertKnownModules(patch.module_keys);
  const { updated_at, limits, module_keys, ...rest } = patch;
  const data = {
    ...rest,
    ...(limits ? { limits: normalizeLimits({ ...(current.limits as Record<string, unknown>), ...limits }) as never } : {}),
    ...(module_keys ? { module_keys: [...new Set(module_keys)] } : {}),
  };
  if (!(await repo.update(id, updated_at, data))) throw conflict('errors.stale_version');
  // What a clinic on this plan may use just changed: every cached resolution is stale.
  await entitlementService.bustAll();
  // 033 (G27): the public plans may show it.
  await invalidatePublicCatalog();
  return present(await mustFind(id));
};

export const setStatus = async (id: string, status: PlanStatus) => {
  await mustFind(id);
  const plan = await repo.setStatus(id, status);
  await invalidatePublicCatalog();
  return present(plan);
};

export const remove = async (id: string) => {
  await mustFind(id);
  if (await repo.isUsed(id)) throw conflict('errors.plan_in_use');
  await repo.remove(id);
  await invalidatePublicCatalog();
};

/** 031 (MVP v1.26 §26 G14): the active public plans as a visitor sees them — prices as two-decimal strings. */
export const publicPlans = async () =>
  (await repo.findAll('active'))
    .filter((plan) => plan.is_public)
    .sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code))
    .map((plan) => ({
      code: plan.code,
      name: plan.name,
      name_ar: plan.name_ar,
      price_monthly: Number(plan.price_monthly).toFixed(2),
      price_yearly: Number(plan.price_yearly).toFixed(2),
      currency: plan.currency,
      limits: plan.limits,
      module_keys: plan.module_keys,
      sort_order: plan.sort_order,
    }));
