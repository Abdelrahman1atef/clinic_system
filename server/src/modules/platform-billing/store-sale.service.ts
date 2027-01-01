import type { PlatformRole } from '@prisma/client';
import { AppError, conflict, forbidden, notFound } from '../../shared/errors';
import { runAsOrganization } from '../../shared/request-context';
import { fromHalalas, toHalalas } from '../../shared/subscription-math';
import { logger } from '../../config/logger';
import { fulfil } from '../billing-webhook/fulfilment.service';
import * as entitlementRepo from '../entitlement/entitlement.repository';
import { resolve } from '../entitlement/entitlement.service';
import { storeOf } from '../plan/store.service';
import * as supportSessions from '../support-session/support-session.service';
import * as operator from '../subscription/subscription.operator';
import * as invoices from '../subscription/subscription.invoices';
import * as repo from './platform-billing.repository';

/**
 * 079 WP-24 T141-01 (LIFE-03, COMM-05): two sales paths, one fulfilment - and the link that lets a refund name what it revokes.
 *
 * **The link is on the grant, not on the line.** A `FeatureGrant` names the platform invoice line that bought it (`origin: 'purchase'`,
 * `origin_ref: <line id>`), which is what #1219 was missing: the columns were there and nothing wrote them. The direction matters - `feature_key` already
 * says which capability the row is, so the line does not have to carry a module key and no column is added. A refund reads the grants whose `origin_ref` is
 * the line and revokes them.
 *
 * **The grant cannot exist without the line.** The invoice is created and issued first, then the collection is recorded, then the grants are written from
 * the invoice's own lines inside one fulfilment attempt keyed on the invoice - so a sale that fails to write leaves the money recorded and no right, which
 * is the recoverable direction, and a repeated sale under the same invoice replays instead of granting twice.
 *
 * **The operator's number is recorded, not derived.** This path exists because clinics buy by manual collection (InstaPay, Vodafone Cash, an agreed price);
 * what matters is that the amount is on the invoice line, the seller and the acceptance are on the audit entry, and the proof reference is on the payment.
 *
 * The unattended path is not here on purpose: a module has no price anywhere in the tree (`ModuleDefinition` carries none, `PlanOfferRevision` is keyed by
 * plan and cycle), so an unattended checkout would have to invent one. It waits on WP-07's T083 catalogue read.
 */
export interface SaleLineInput {
  module_key: string;
  /** The agreed price, as money (`299.00`), not minor units - the operator types what was agreed. */
  amount: string;
  /** Null or absent sells a permanent right; a date sells a term. */
  ends_at?: string | null;
}

export interface AssistedSaleInput {
  /** The live support session the operator is working inside; a sale without one is refused. */
  support_session_id: string;
  /** Who accepted the sale on the clinic's side. */
  accepted_by: string;
  /** The collection's reference: an InstaPay reference, a transfer number, a receipt. */
  proof: string;
  reason: string;
  lines: SaleLineInput[];
}

export interface SaleActor {
  id: string;
  role: PlatformRole;
}

/**
 * A sale happens inside a support session, because the operator is acting on the clinic's account: `start` opens one, and this refuses anything without a
 * live one belonging to this administrator and this clinic. The error key is the platform's own refusal rather than a new one - the console shows "this
 * action is not allowed" and the audit entry says why.
 */
const requireSupportSession = async (sessionId: string, organizationId: string, adminId: string): Promise<void> => {
  const live = await supportSessions.list({ organization_id: organizationId, status: 'active', platform_admin_id: adminId });
  const session = live.items.find((row) => row.id === sessionId);
  if (!session || !session.expires_at || new Date(session.expires_at).getTime() <= Date.now()) throw forbidden('errors.support_session_required');
};

/** One invoice line's amount in minor units: what was charged if the line records it, otherwise what it says. */
const lineMinor = (line: { charged_amount_minor: bigint | null; amount: unknown }): number =>
  line.charged_amount_minor !== null ? Number(line.charged_amount_minor) : toHalalas(String(line.amount));

/**
 * `POST /platform/tenants/:id/store/sales` - the assisted sale: one invoice, the collection recorded, one grant per line, all from one fulfilment attempt.
 *
 * The lock is taken by `operator.markPaid` itself (it is not re-entrant), so this does not take it again; the invoice and the grants are not money steps that
 * a billing run could race - a renewal extends a subscription's period and never touches a manual store invoice.
 */
export const assistedSale = async (organizationId: string, input: AssistedSaleInput, admin: SaleActor) => {
  await requireSupportSession(input.support_session_id, organizationId, admin.id);
  const now = new Date();
  const priced = input.lines.map((line) => ({ ...line, minor: toHalalas(line.amount) }));

  /**
   * Before any money moves, every line must be something a purchase would actually grant.
   *
   * A grant is an input to the resolver, not a substitute for it: `resolve` answers `(plan || granted) && specialtyOk && flagOn !== false`, and a live override
   * is read *instead of* the grants. So a grant for a module the clinic's specialty does not carry, or that an override switched off, or that a platform switch
   * has off or not yet in force, entitles nothing - the clinic would pay and the API would keep refusing. `storeOf` is the product's own answer to "would a
   * purchase fix this", and this is the one place a purchase is taken, so it is asked here rather than at each screen.
   *
   * This sits above `createDraft`/`markPaid` on purpose: a refusal after the money is the worst order available.
   */
  const store = new Map(storeOf(await resolve(organizationId)).map((entry) => [entry.key, entry]));
  for (const line of priced) {
    const entry = store.get(line.module_key);
    if (!entry) throw new AppError(400, 'errors.validation_error', [{ field: 'module_key', key: 'errors.module_not_sellable' }]);
    // An allow-list, not a deny-list: only the two states that mean "a purchase would grant this" may be sold. A state added to `StoreState` later is refused
    // until someone decides it is sellable, rather than becoming sellable by being added - the difference between a rule that holds and a list that has to be
    // remembered.
    if (entry.state !== 'owned' && entry.state !== 'eligible') {
      if (entry.state === 'withheld') {
        throw new AppError(409, 'errors.module_withheld', [{ field: 'module_key', key: `errors.withheld.${entry.withheld_by ?? 'plan'}`, value: line.module_key }]);
      }
      // A dependent module is the same defect one step earlier: the resolver withholds it on eligibility until its prerequisite is held, so a sale of it alone
      // would take money for a capability the API keeps refusing. The store shows the prerequisite rather than a buy button, and so does this.
      if (entry.state === 'dependent') {
        throw new AppError(409, 'errors.module_needs_prerequisite', [
          { field: 'module_key', key: 'errors.prerequisite_required', value: line.module_key },
          { field: 'prerequisite', key: entry.missing_prerequisite ?? '' },
        ]);
      }
      throw new AppError(409, 'errors.module_not_sellable', [{ field: 'module_key', key: 'errors.module_not_sellable', value: line.module_key }]);
    }
    // A zero or negative price is not a sale: it would record a paid invoice and a grant for nothing. Goodwill belongs in an override, which is a decision
    // with a reason and an end, not in a purchase that cannot be told apart from a mistake.
    if (line.minor <= 0) throw new AppError(400, 'errors.validation_error', [{ field: 'amount', key: 'errors.amount_required' }]);
  }

  const invoiceId = await runAsOrganization(organizationId, async () => {
    const draft = await invoices.createDraft({
      organization_id: organizationId,
      subscription_id: null,
      kind: 'manual',
      lines: priced.map((line) => ({
        description: `Store purchase: ${line.module_key}`.slice(0, 200),
        description_ar: `شراء من المتجر: ${line.module_key}`.slice(0, 200),
        unit_halalas: line.minor,
        amount_halalas: line.minor,
        charged_amount_minor: BigInt(line.minor),
        charged_currency: 'SAR',
        charged_minor_digits: 2,
      })),
    });
    const issued = await invoices.issue(draft.id, organizationId, now);
    await operator.markPaid(issued.id, organizationId, { reference: input.proof.slice(0, 100), received_at: now }, admin.id);
    return issued.id;
  });

  const answer = await fulfil(
    { organization_id: organizationId, idempotency_key: `store-sale:${invoiceId}`, kind: 'store_sale' },
    async () => {
      const invoice = await repo.findInvoiceDetail(invoiceId);
      if (!invoice) throw notFound('errors.not_found');
      // Every line's grant in one transaction: a sale that fails on its second line leaves no right from its first.
      const written = await entitlementRepo.replaceGrants(priced.map((line, index) => {
        const row = invoice.lines[index];
        if (!row) throw new Error(`store sale line ${index} is missing from invoice ${invoiceId}`);
        return {
          organization_id: organizationId,
          feature_key: line.module_key,
          scope: 'organization',
          // The table holds `(kind = 'permanent') = (ends_at IS NULL)`: a dated right is a term, an undated one is permanent.
          kind: line.ends_at ? 'term' : 'permanent',
          ends_at: line.ends_at ? new Date(line.ends_at) : null,
          origin: 'purchase',
          origin_ref: row.id,
          // The seller is a platform administrator, not a clinic user, so `created_by` stays empty and the audit entry carries who sold it.
          created_by: null,
          reason: `Store sale ${invoice.number ?? invoice.id} by ${input.accepted_by}: ${input.reason}`.slice(0, 500),
        };
      }));
      return { invoice_id: invoiceId, lines: written.map((row, index) => ({ line_id: row.id, module_key: priced[index].module_key })) };
    }
  );

  return { invoice_id: invoiceId, outcome: answer.outcome, lines: input.lines.map((line) => ({ module_key: line.module_key, amount: line.amount })) };
};

/**
 * `POST /platform/platform-invoice-lines/:id/refund` - a refund that names one line, and revokes exactly the capability that line bought.
 *
 * The money moves first (`operator.refund` records the credit note and, on a card, asks the gateway), then the grant goes. That order is deliberate: a
 * failure between the two leaves the clinic its money and its capability, which a person can see and finish; the other order would take the capability and
 * keep the money, which is the one outcome a refund must never produce. A revocation that fails after the money moved is logged as `billing.refund_unrecorded`
 * with the line, so the trail says what is left to do.
 *
 * **The chain is the point.** An upgrade supersedes the grant the purchase wrote, so the live row for that capability is no longer the one naming this line.
 * The refund walks each chain forward to its head and revokes the head, which is the capability the clinic actually holds - and it does not touch a head
 * that came from a different line, because that head is not in this chain.
 */
export const refundLine = async (lineId: string, input: { reason: string }, admin: SaleActor) => {
  const line = await repo.findLine(lineId);
  if (!line) throw notFound('errors.not_found');
  const organizationId = line.organization_id;
  const invoice = await repo.findInvoiceDetail(line.invoice_id);
  if (!invoice) throw notFound('errors.not_found');
  const payment = invoice.payments.find((row) => row.status === 'succeeded' || row.status === 'partially_refunded');
  if (!payment) throw conflict('errors.nothing_to_pay');

  // The live head of every chain this line started. Nothing live means the line was already refunded, or it never bought a capability - both are a refusal
  // rather than a second refund.
  const heads = await entitlementRepo.liveHeadsFrom(organizationId, lineId);
  if (!heads.length) throw conflict('errors.nothing_to_pay');

  const amount = lineMinor(line);
  const refunded = await operator.refund(payment.id, organizationId, { amount: fromHalalas(amount), reason: input.reason }, admin.id);

  const now = new Date();
  const revoked: string[] = [];
  for (const head of heads) {
    try {
      await entitlementRepo.replaceGrant({
        organization_id: organizationId,
        feature_key: head.feature_key,
        scope: 'organization',
        kind: 'term',
        ends_at: now,
        origin: 'refund',
        origin_ref: lineId,
        created_by: null,
        reason: `Refunded ${fromHalalas(amount)} on invoice ${invoice.number ?? invoice.id}: ${input.reason}`.slice(0, 500),
      });
      revoked.push(head.feature_key);
    } catch (error) {
      logger.error('billing.refund_unrecorded', { organization_id: organizationId, line_id: lineId, feature_key: head.feature_key, error: (error as Error).message });
      throw new AppError(500, 'errors.unexpected', [{ field: 'line_id', key: 'errors.refund_grant_not_revoked' }]);
    }
  }
  return { organization_id: organizationId, credit_note_id: refunded.credit_note_id, number: refunded.number, refunded: refunded.refunded, revoked };
};
