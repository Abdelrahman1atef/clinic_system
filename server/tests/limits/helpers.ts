import { prisma } from '../setup/db';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { MODULE_KEYS } from '../../src/config/modules';

export type LimitName = 'users' | 'providers' | 'branches' | 'messages_per_month' | 'storage_bytes';
export type LimitValues = Partial<Record<LimitName, number | null>>;

let counter = 0;

/** Puts the organisation on a fresh plan with every module and exactly these limits (a missing one is unlimited). */
export const useLimits = async (organizationId: string, limits: LimitValues) => {
  counter += 1;
  const plan = await prisma.plan.create({
    data: {
      code: `limits_${Date.now()}_${counter}`,
      name: 'Limited',
      name_ar: 'محدودة',
      limits: { users: null, providers: null, branches: null, messages_per_month: null, storage_bytes: null, ...limits },
      module_keys: [...MODULE_KEYS],
    },
  });
  await prisma.organization.update({ where: { id: organizationId }, data: { plan_id: plan.id } });
  await entitlementService.bust(organizationId);
  return plan;
};

const ADMIN_ID = '00000000-0000-4000-8000-000000000001';

/** A live (or, with a past `endsAt`, expired) override row. */
export const overrideLimit = (organizationId: string, key: LimitName, value: number | null, endsAt: Date) =>
  prisma.tenantLimitOverride.upsert({
    where: { organization_id_limit_key: { organization_id: organizationId, limit_key: key } },
    update: { value: value === null ? null : BigInt(value), ends_at: endsAt, reason: 'test' },
    create: { organization_id: organizationId, limit_key: key, value: value === null ? null : BigInt(value), reason: 'test', ends_at: endsAt, set_by: ADMIN_ID },
  });

export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
