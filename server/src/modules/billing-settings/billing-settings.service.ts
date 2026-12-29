import { AppError, notFound } from '../../shared/errors';
import { currencyChanged } from '../../shared/currency-context';
import type { Prisma } from '@prisma/client';
import { money } from '../../shared/money';
import * as auditService from '../audit/audit.service';
import * as repo from './billing-settings.repository';

/** 022 (MVP v1.17 §12 rule 12): the organisation's tax and fee settings and the providers' own fees. */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

type Settings = NonNullable<Awaited<ReturnType<typeof repo.findSettings>>>;
type FeeUser = NonNullable<Awaited<ReturnType<typeof repo.findUser>>>;

const feeOrNull = (v: { toString(): string } | null) => (v === null ? null : money(v.toString()));

const settingsOf = (o: Settings) => ({
  // Percentages keep two decimals whatever the currency (045: `money` follows the clinic currency's digits).
  vat_rate: Number(o.vat_rate.toString()).toFixed(2),
  vat_exempt_citizens: o.vat_exempt_citizens,
  // 049 (MVP v1.47 §5 SR2): `null` = not chosen yet (a new clinic); "0.00" = free, chosen on purpose.
  default_new_consultation_fee: feeOrNull(o.default_new_consultation_fee),
  default_follow_up_fee: feeOrNull(o.default_follow_up_fee),
  // Owner decision 2026-12-29: the clinic's price for each numbered follow-up in its window (`sequence` 1 = the first). A number
  // with no row takes `default_follow_up_fee`, so an empty list is a clinic that prices every follow-up the same.
  follow_up_fees: o.follow_up_fees.map((f) => ({ sequence: f.sequence, amount: feeOrNull(f.amount) })),
  payment_terms_days: o.payment_terms_days,
  // 037 (MVP v1.33 §12 rule 30): `null` = no cap.
  max_discount_pct: o.max_discount_pct === null ? null : Number(o.max_discount_pct.toString()).toFixed(2),
  // 039 (MVP v1.35 §12 rule 33): payment before the waiting room — on by default, the full patient share or any payment.
  checkin_payment_required: o.checkin_payment_required,
  checkin_payment_rule: o.checkin_payment_rule,
  currency: o.currency,
  tax_id: o.tax_id,
  // 049 (§5 SR3): the first save of these settings — invoices are issued only once it is set (§12 rule 17).
  billing_confirmed_at: o.billing_confirmed_at ? o.billing_confirmed_at.toISOString() : null,
});

const feesOf = (u: FeeUser) => ({
  id: u.id,
  new_consultation_fee: feeOrNull(u.new_consultation_fee),
  follow_up_fee: feeOrNull(u.follow_up_fee),
});

/** `GET /billing-settings`: the settings and the branch country; the active providers with their own fees only for a caller who may write them (Billing Settings Write). */
export const getSettings = async (actor: Actor, canWrite: boolean) => {
  const [org, country, providers] = await Promise.all([
    repo.findSettings(actor.organization_id),
    repo.branchCountry(actor.branch_id),
    canWrite ? repo.findProviders(actor.organization_id) : Promise.resolve(null),
  ]);
  if (!org) throw notFound('errors.not_found');
  // MVP v1.37 §12 rule 34: whether the currency can still be changed (no issued invoice or payment yet).
  const currency_locked = await repo.hasMoneyRecords(actor.organization_id);
  if (!providers) return { ...settingsOf(org), country, currency_locked };
  return {
    ...settingsOf(org),
    country,
    currency_locked,
    providers: providers.map((p) => ({
      ...feesOf(p),
      first_name: p.first_name,
      last_name: p.last_name,
      first_name_ar: p.first_name_ar,
      last_name_ar: p.last_name_ar,
    })),
  };
};

const SETTING_FIELDS = [
  'vat_rate', 'vat_exempt_citizens', 'default_new_consultation_fee', 'default_follow_up_fee', 'payment_terms_days', 'checkin_payment_required', 'checkin_payment_rule',
  // MVP v1.37 §12 rule 34: the clinic's currency, while it has no money records (`assertCurrencyChangeable`).
  'currency',
] as const;

/**
 * Owner 2026-10-23 (MVP v1.37 §12 rule 34): the clinic chooses its currency freely until its first issued invoice or payment —
 * invoices, receipts and reports carry no currency of their own, so a later change would relabel them. Used by Billing settings
 * and by `PUT /organizations/:id`.
 */
export const assertCurrencyChangeable = async (organization_id: string, current: string, next: unknown, tx?: Prisma.TransactionClient) => {
  if (typeof next !== 'string' || next === current) return;
  if (await repo.hasMoneyRecords(organization_id, tx)) {
    throw new AppError(409, 'billing_settings.currency_locked', [{ field: 'currency', key: 'billing_settings.currency_locked' }]);
  }
};

/**
 * F1 (audit C5-20): the currency check and the write that follows it, as one step. A save that does not change the currency runs `write`
 * as it always did; one that does takes the clinic's currency lock first (`shared/currency-lock.ts`), checks for money records and writes
 * on the same transaction - so a first invoice or payment made at the same moment is either seen by the check (409) or waits for the change.
 */
export const writeWithCurrencyLock = async <T>(
  organization_id: string,
  current: string,
  next: unknown,
  write: (tx?: Prisma.TransactionClient) => Promise<T>
): Promise<T> => {
  if (typeof next !== 'string' || next === current) return write();
  return repo.inCurrencyChange(organization_id, async (tx) => {
    await assertCurrencyChangeable(organization_id, current, next, tx);
    return write(tx);
  });
};

/**
 * `PUT /billing-settings` (Billing Settings Write): named fields change, the rest stay; the organisation `update` is recorded here. 049 (MVP
 * v1.47 §5 SR2–SR3): a default fee sent empty (`null`) stays as it is — a choice is never un-made — and the first save, a confirming
 * one too, stamps `billing_confirmed_at` (in the same audit entry); later saves keep it.
 */
export const updateSettings = async (body: Record<string, unknown>, actor: Actor, meta: RequestMeta) => {
  const before = await repo.findSettings(actor.organization_id);
  if (!before) throw notFound('errors.not_found');
  const data: Record<string, unknown> = {};
  for (const field of SETTING_FIELDS) if (body[field] !== undefined && body[field] !== null) data[field] = body[field];
  // 037: the maximum discount may be cleared (`null` = no cap).
  if (body.max_discount_pct !== undefined) data.max_discount_pct = body.max_discount_pct;
  if (!before.billing_confirmed_at) data.billing_confirmed_at = new Date();
  // Owner decision 2026-12-29: the follow-up ladder travels with the settings it prices, in the same transaction - a clinic that
  // lowers its count and keeps a stale fourth price would be charged for a follow-up it no longer allows.
  const ladder = body.follow_up_fees as { sequence: number; amount: number }[] | undefined;
  const writeAll = async (tx?: Prisma.TransactionClient) => {
    const written = await repo.updateSettings(actor.organization_id, data, tx);
    if (ladder === undefined) return written;
    await repo.replaceFollowUpFees(actor.organization_id, ladder, tx);
    // Read back inside the same transaction, after both writes, and answer with that. The organisation update carries the ladder as it was *before*
    // this call - its rows are written after it - so a save that worked answered with the old ladder, and a clear that worked answered with the row it
    // had just deleted. Both were 200 and both were wrong about what was stored, which is the worst way to be wrong (#1128).
    return (await repo.findSettings(actor.organization_id, tx)) ?? written;
  };
  const after =
    Object.keys(data).length > 0 || ladder !== undefined
      ? await writeWithCurrencyLock(actor.organization_id, before.currency, body.currency, (tx) =>
          ladder === undefined ? writeAll(tx) : repo.inTransaction((own) => writeAll(own)),
        )
      : before;
  // 045 (§12 rule 36): a new currency's digits apply to this answer and every later request at once.
  if (after.currency !== before.currency) await currencyChanged(actor.organization_id, after.currency);
  // Every save is recorded, a confirming one too (`changes` null once confirmed): the first one carries `billing_confirmed_at`,
  // which the *Finish setup* list reads (MVP v1.47 §5 SR1) — an Owner who reviewed the defaults and pressed *Save* has done it.
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'billing_settings',
    entity_id: actor.organization_id,
    description: auditService.describe('update', 'billing_settings', actor.organization_id),
    changes: auditService.diff(auditService.sanitize({ ...settingsOf(before) }), auditService.sanitize({ ...settingsOf(after) })),
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return { ...settingsOf(after), country: await repo.branchCountry(actor.branch_id), currency_locked: await repo.hasMoneyRecords(actor.organization_id) };
};

/** `PUT /users/:id/fees` (Billing Settings Write): providers only; `null` returns a fee to the organisation default. The audit
 * middleware records the user update (the fee fields before and after). */
export const updateFees = async (id: string, body: Record<string, unknown>, organization_id: string) => {
  const user = await repo.findUser(id, organization_id);
  if (!user) throw notFound('errors.user_not_found');
  if (!user.is_provider) throw new AppError(422, 'user.not_provider', [{ field: 'user', key: 'user.not_provider' }]);
  const data: Record<string, unknown> = {};
  for (const field of ['new_consultation_fee', 'follow_up_fee'] as const) if (body[field] !== undefined) data[field] = body[field];
  return feesOf(Object.keys(data).length > 0 ? await repo.updateFees(id, data) : user);
};
