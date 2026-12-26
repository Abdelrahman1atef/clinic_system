import type { Prisma } from '@prisma/client';
import { conflict } from '../../shared/errors';
import * as repo from './plan.repository';

/**
 * 079 WP-07 T130-01 (COMM-11): the price a clinic was quoted, kept as an immutable revision.
 *
 * The defect this exists for: a `Subscription` carries `plan_id` and `cycle` and **no amount**, so what a clinic is charged is read off the plan row at billing
 * time. Repricing the plan therefore changes what an existing subscription pays, and an issued invoice cannot be reproduced from anything. A revision is the
 * row a quote, an order or an invoice names instead, and it carries the inputs the price came from - currency, minor-unit scale, market, tax basis and rate
 * version, rounding rule - so a document can be recomputed rather than remembered.
 *
 * A correction is a new revision whose window starts when the previous one ends. Nothing here updates a row a document already names.
 */
export interface OfferInput {
  plan_id: string;
  cycle: 'monthly' | 'yearly';
  price_minor: bigint;
  currency: string;
  minor_digits?: number;
  market?: string | null;
  tax_basis?: string | null;
  tax_rate_bp?: number | null;
  rate_version?: string | null;
  rounding_rule?: string;
  /** When the offer becomes the one in force. Defaults to now. */
  effective_from?: Date;
}

/** The revision in force at an instant: started, and either open-ended or ending after it. Null when nothing covers it. */
export const offerAt = async (tx: Prisma.TransactionClient, planId: string, cycle: 'monthly' | 'yearly', at: Date) =>
  tx.planOfferRevision.findFirst({
    where: { plan_id: planId, cycle, effective_from: { lte: at }, OR: [{ effective_to: null }, { effective_to: { gt: at } }] },
    orderBy: { revision: 'desc' },
  });

/** The same question asked outside a transaction, which is where an invoice line is priced: the caller has a plan and a period start, not a client. */
export const offerInForce = (planId: string, cycle: 'monthly' | 'yearly', at: Date) => repo.offerInForce(planId, cycle, at);

/** The earliest revision for a cycle, or null when the plan has never had one. */
export const firstOffer = (planId: string, cycle: 'monthly' | 'yearly') => repo.firstOffer(planId, cycle);

/**
 * The requote rule: a quote whose window has passed is not confirmed at the old price, it is refused so the caller asks for a fresh one. Silence here would be
 * a clinic charged a price nobody offered it.
 */
export const requireOffer = async (tx: Prisma.TransactionClient, planId: string, cycle: 'monthly' | 'yearly', at: Date) => {
  const offer = await offerAt(tx, planId, cycle, at);
  if (!offer) throw conflict('errors.offer_expired');
  return offer;
};

/**
 * Publishes the next revision for a plan and term: it closes the one in force at that instant and inserts the successor. A start that is not after the open
 * revision's start is refused rather than written, because two revisions claiming the same window make "the offer in force" a coin toss.
 */
export const openRevision = async (tx: Prisma.TransactionClient, input: OfferInput, actorId: string | null) => {
  const from = input.effective_from ?? new Date();
  const open = await tx.planOfferRevision.findFirst({
    where: { plan_id: input.plan_id, cycle: input.cycle, effective_to: null }, orderBy: { revision: 'desc' },
  });
  if (open) {
    if (open.effective_from.getTime() >= from.getTime()) throw conflict('errors.offer_revision_order');
    await tx.planOfferRevision.update({ where: { id: open.id }, data: { effective_to: from } });
  }
  const last = await tx.planOfferRevision.findFirst({ where: { plan_id: input.plan_id, cycle: input.cycle }, orderBy: { revision: 'desc' } });
  return tx.planOfferRevision.create({
    data: {
      plan_id: input.plan_id, cycle: input.cycle, price_minor: input.price_minor, currency: input.currency,
      minor_digits: input.minor_digits ?? 2, market: input.market ?? null, tax_basis: input.tax_basis ?? null,
      tax_rate_bp: input.tax_rate_bp ?? null, rate_version: input.rate_version ?? null,
      rounding_rule: input.rounding_rule ?? 'half_up', effective_from: from, revision: (last?.revision ?? 0) + 1, created_by: actorId,
    },
  });
};
