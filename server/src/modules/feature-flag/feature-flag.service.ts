import type { FeatureFlag, TenantFeatureOverride } from '@prisma/client';
import { ESSENTIAL_MODULE_KEYS } from '../../config/modules';
import { AppError, notFound } from '../../shared/errors';
import * as entitlementService from '../entitlement/entitlement.service';
import * as repo from './feature-flag.repository';

/**
 * 028 US5 (MVP v1.23 §25 P44, FR-024–FR-025): the global switch of a feature key (a module or a sub-feature) and a
 * clinic's own switch with a reason and an end date. An override beats the global state while it lasts, so a feature can be
 * piloted for one clinic or stopped for one; both end by reading the clock (no job). Essential modules cannot be switched
 * off by anything. Every change clears the affected resolutions and returns the before / after state for the audit entry.
 */
export interface FlagInput {
  default_enabled: boolean;
  starts_at?: Date | null;
  reason: string;
}

export interface OverrideInput {
  enabled: boolean;
  reason: string;
  ends_at: Date;
}

const presentFlag = (flag: FeatureFlag, overrides = 0) => ({
  key: flag.key,
  description: flag.description,
  description_ar: flag.description_ar,
  default_enabled: flag.default_enabled,
  starts_at: flag.starts_at,
  updated_at: flag.updated_at,
  overrides,
});

const presentOverride = (o: TenantFeatureOverride) => ({
  key: o.key,
  enabled: o.enabled,
  reason: o.reason,
  ends_at: o.ends_at,
  set_by: o.set_by,
  updated_at: o.updated_at,
});

const state = (flag: { default_enabled: boolean; starts_at: Date | null } | null) =>
  flag ? { default_enabled: flag.default_enabled, starts_at: flag.starts_at } : null;

const refuseEssential = (key: string) => {
  if (ESSENTIAL_MODULE_KEYS.includes(key)) throw new AppError(422, 'errors.essential_module', { code: 'essential_module' });
};

export const list = async () => {
  const [flags, counts] = await Promise.all([repo.listFlags(), repo.countLiveOverrides(new Date())]);
  return flags.map((f) => presentFlag(f, counts.get(f.key) ?? 0));
};

export const setFlag = async (key: string, input: FlagInput, adminId: string) => {
  refuseEssential(key);
  const before = await repo.findFlag(key);
  const row = await repo.upsertFlag(key, { default_enabled: input.default_enabled, starts_at: input.starts_at ?? null, updated_by: adminId });
  await entitlementService.bustAll();
  return { flag: presentFlag(row), changes: { key, before: state(before), after: state(row) } };
};

export const setOverride = async (organizationId: string, key: string, input: OverrideInput, adminId: string) => {
  refuseEssential(key);
  if (!(await repo.organizationExists(organizationId))) throw notFound('errors.organization_not_found');
  const before = await repo.findOverride(organizationId, key);
  const row = await repo.upsertOverride(organizationId, key, { enabled: input.enabled, reason: input.reason, ends_at: input.ends_at, set_by: adminId });
  await entitlementService.bust(organizationId);
  return {
    override: presentOverride(row),
    changes: { key, before: before ? { enabled: before.enabled, ends_at: before.ends_at } : null, after: { enabled: row.enabled, ends_at: row.ends_at } },
  };
};

export const removeOverride = async (organizationId: string, key: string) => {
  const before = await repo.findOverride(organizationId, key);
  if (!before || !(await repo.deleteOverride(organizationId, key))) throw notFound('errors.override_not_found');
  await entitlementService.bust(organizationId);
  return { key, before: { enabled: before.enabled, ends_at: before.ends_at }, after: null };
};
