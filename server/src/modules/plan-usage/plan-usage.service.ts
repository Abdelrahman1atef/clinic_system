import { MODULES } from '../../config/modules';
import * as entitlementService from '../entitlement/entitlement.service';
import * as limitService from '../limit/limit.service';
import { LIMIT_KEYS } from '../plan/plan.constants';

type Translate = (key: string) => string;

const DAY_MS = 86_400_000;

/**
 * 028 (MVP v1.23 §25 P38, FR-022, contracts/clinic-api-changes.md *Plan*): the clinic's own view of what it has — the plan,
 * each module (included, read-only or not included), each limit with its use, the live overrides, the trial days left and
 * where to ask for more. Counts and the plan only; nothing here belongs to another clinic.
 */
export const planUsage = async (organization_id: string, t: Translate, now: Date = new Date()) => {
  const [entitlements, detail, organization] = await Promise.all([
    entitlementService.resolve(organization_id),
    limitService.detail(organization_id, now),
    limitService.organizationBrief(organization_id),
  ]);
  const { limits: _limits, ...plan } = detail.plan_ref;
  return {
    plan,
    modules: MODULES.map((m) => ({
      key: m.key,
      name: t(m.name_key),
      kind: m.kind,
      entitled: entitlements.modules.includes(m.key),
      read_only: entitlements.readOnlyModules.includes(m.key),
    })),
    limits: LIMIT_KEYS.map((key) => ({ key, allowed: detail.effective[key], used: detail.usage[key] })),
    overrides: detail.overrides.map((o) => ({ limit_key: o.limit_key, value: o.value, ends_at: o.ends_at, reason: o.reason })),
    trial_days_left: organization.trial_ends_at ? Math.max(0, Math.ceil((organization.trial_ends_at.getTime() - now.getTime()) / DAY_MS)) : null,
    upgrade_hint: limitService.upgradeHint(),
  };
};
