// 028: plans are global rows (no organisation) — read and written through the audited bypass client.
import type { Prisma, PlanStatus } from '@prisma/client';
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

export interface PlanWrite {
  code: string;
  name: string;
  name_ar: string;
  price_monthly: number;
  price_yearly: number;
  limits: Prisma.InputJsonValue;
  module_keys: string[];
  is_public: boolean;
  sort_order: number;
}

export const findAll = async (status?: PlanStatus) => {
  const plans = await bypassPrisma.plan.findMany({
    where: status ? { status } : {},
    orderBy: [{ sort_order: 'asc' }, { created_at: 'asc' }],
    include: { _count: { select: { organizations: true } } },
  });
  return plans.map(({ _count, ...plan }) => ({ ...plan, tenants_count: _count.organizations }));
};

export const findById = (id: string) => bypassPrisma.plan.findUnique({ where: { id } });

export const codeTaken = async (code: string): Promise<boolean> =>
  (await bypassPrisma.plan.count({ where: { code: { equals: code, mode: 'insensitive' } } })) > 0;

export const create = (data: PlanWrite, created_by: string) => bypassPrisma.plan.create({ data: { ...data, created_by } });

/** Updates only while `updated_at` still equals the version the operator read; false when it moved first. */
export const update = async (id: string, expected: Date, data: Partial<Omit<PlanWrite, 'code'>>): Promise<boolean> =>
  (await bypassPrisma.plan.updateMany({ where: { id, updated_at: expected }, data: { ...data, updated_at: new Date() } })).count === 1;

export const setStatus = (id: string, status: PlanStatus) => bypassPrisma.plan.update({ where: { id }, data: { status } });

/** A plan counts as used when a clinic is on it now or its history names it. */
export const isUsed = async (id: string): Promise<boolean> => {
  const [now, history] = await Promise.all([
    bypassPrisma.organization.count({ where: { plan_id: id } }),
    bypassPrisma.organizationPlanChange.count({ where: { OR: [{ from_plan_id: id }, { to_plan_id: id }] } }),
  ]);
  return now + history > 0;
};

export const remove = (id: string) => bypassPrisma.plan.delete({ where: { id } });

/**
 * 079 WP-07 T130-02: the revision in force for a plan and term at an instant. One where-clause, used by the service's transactional read and by the
 * standalone one the invoice path needs, so "the offer in force" cannot mean two different things in two places.
 */
export const offerInForce = (planId: string, cycle: 'monthly' | 'yearly', at: Date) =>
  bypassPrisma.planOfferRevision.findFirst({
    where: { plan_id: planId, cycle, effective_from: { lte: at }, OR: [{ effective_to: null }, { effective_to: { gt: at } }] },
    orderBy: { revision: 'desc' },
  });

/** The earliest revision a plan ever published for a cycle, or null when it has never had one - the only case a line may be priced from the plan row. */
export const firstOffer = (planId: string, cycle: 'monthly' | 'yearly') =>
  bypassPrisma.planOfferRevision.findFirst({ where: { plan_id: planId, cycle }, orderBy: { revision: 'asc' } });
