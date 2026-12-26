/**
 * 079 WP-18 T108/T109 — the purchasing rules that decide money, in one place and without a database.
 *
 * Three things here are load-bearing and each has a test beside it:
 *
 * 1. **A quote is compared on what it lands at**, not on its unit prices: `sum(quantity × unit price) + freight − discount`,
 *    in integer minor units. Nothing rounds twice, and two quotes in different currencies are refused rather than converted,
 *    because this package has no approved exchange rate (OD-26 owns landed-cost allocation, not FX).
 * 2. **An approval belongs to a revision.** OD-24: a purchase order is committed only after a versioned approval, so editing
 *    an approved order produces a new revision that is *not* approved. The order row keeps `approved_revision_no`, and the
 *    commit guard compares it with `current_revision_no` — an approval of revision 2 can never release revision 3.
 * 3. **Quantities are milli-units and money is minor units**, the same convention as the stock tables, so a purchasing line
 *    can be compared with a receipt without a float in between.
 */
import { AppError } from '../../shared/errors';

/** Quantities are stored as thousandths of the line's `unit`. */
export const QUANTITY_SCALE = 1000n;

export type QuoteLineInput = { quantity_milli: bigint; unit_price_minor: bigint };
export type QuoteInput = {
  id: string;
  supplier_name: string;
  currency: string;
  freight_minor: bigint;
  discount_minor: bigint;
  valid_until?: Date | null;
  lines: readonly QuoteLineInput[];
};

export type QuoteTotals = { subtotal_minor: bigint; total_minor: bigint };
export type RankedQuote = QuoteTotals & { id: string; supplier_name: string; currency: string; rank: number };

const refusal = (status: number, code: string) => new AppError(status, code, [{ field: 'lines', key: code }]);

/**
 * `quantity_milli × unit_price_minor / 1000`, rounded half up, in integer arithmetic.
 *
 * The half-up rule is deliberate and it is the one the stock receipts use: a purchase order that rounded a half-unit down
 * would disagree with the invoice that arrives against it. BigInt keeps a large line exact, and the result is refused rather
 * than silently narrowed when it leaves the safe integer range.
 */
export const lineTotalMinor = ({ quantity_milli, unit_price_minor }: QuoteLineInput): bigint => {
  if (quantity_milli <= 0n) throw refusal(422, 'procurement.quantity_positive');
  if (unit_price_minor < 0n) throw refusal(422, 'procurement.price_not_negative');
  const scaled = quantity_milli * unit_price_minor;
  const rounded = (scaled + QUANTITY_SCALE / 2n) / QUANTITY_SCALE;
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER) || rounded < -BigInt(Number.MAX_SAFE_INTEGER)) {
    throw refusal(422, 'procurement.amount_too_large');
  }
  return rounded;
};

export const quoteTotals = (quote: Pick<QuoteInput, 'lines' | 'freight_minor' | 'discount_minor'>): QuoteTotals => {
  if (quote.freight_minor < 0n) throw refusal(422, 'procurement.freight_not_negative');
  if (quote.discount_minor < 0n) throw refusal(422, 'procurement.discount_not_negative');
  const subtotal_minor = quote.lines.reduce((sum, line) => sum + lineTotalMinor(line), 0n);
  const total_minor = subtotal_minor + quote.freight_minor - quote.discount_minor;
  if (total_minor < 0n) throw refusal(422, 'procurement.total_not_negative');
  return { subtotal_minor, total_minor };
};

/**
 * Rank the quotes for one request, cheapest landed total first. Ties keep the earlier quote, so the ranking of unchanged
 * quotes does not move between two reads. Mixed currencies are refused: a comparison across them would be a made-up rate.
 */
export const rankQuotes = (quotes: readonly QuoteInput[]): RankedQuote[] => {
  const currencies = new Set(quotes.map((quote) => quote.currency.toUpperCase()));
  if (currencies.size > 1) throw refusal(422, 'procurement.quote_currency_mismatch');
  return quotes
    .map((quote) => ({ id: quote.id, supplier_name: quote.supplier_name, currency: quote.currency, ...quoteTotals(quote) }))
    .sort((left, right) => (left.total_minor === right.total_minor ? 0 : left.total_minor < right.total_minor ? -1 : 1))
    .map((quote, index) => ({ ...quote, rank: index + 1 }));
};

export type OrderApprovalState = {
  status: string;
  current_revision_no: number;
  approved_revision_no?: number | null;
};

/**
 * The order statuses the lifecycle writes: an order is created `draft`, a decision makes it `approved` (or puts it back to
 * `draft` when the revision is rejected), and a commit makes it `committed`. `pending_approval` and `cancelled` belong to the
 * wider vocabulary this package describes - nothing raises an order into a pending state, and cancelling an order is T112's -
 * so neither is offered as a filter value that could never match (#858).
 */
export const ORDER_STATUSES = ['draft', 'approved', 'committed'] as const;

/** The request statuses the lifecycle writes: created, sent, turned into an order, or cancelled (#858). */
export const REQUEST_STATUSES = ['draft', 'submitted', 'converted', 'cancelled'] as const;

/**
 * OD-24: the guard that makes "approved" mean "this version of this order". It returns nothing on success and throws the
 * reason otherwise, so every caller — commit, send to supplier, print — refuses through one path.
 */
export const assertApprovedRevisionCurrent = (order: OrderApprovalState): void => {
  if (order.status === 'cancelled') throw refusal(409, 'procurement.order_cancelled');
  if (order.approved_revision_no == null) throw refusal(409, 'procurement.order_not_approved');
  if (order.approved_revision_no !== order.current_revision_no) throw refusal(409, 'procurement.order_revision_not_approved');
};

export const assertCommitAllowed = (order: OrderApprovalState & { committed_at?: Date | null }): void => {
  if (order.committed_at) throw refusal(409, 'procurement.order_already_committed');
  assertApprovedRevisionCurrent(order);
  if (order.status !== 'approved') throw refusal(409, 'procurement.order_not_approved');
};

/**
 * Editing an approved order: the next revision starts unapproved, and the order drops back to draft. The approval of the
 * previous revision is history, kept as a row, never as the order's current permission.
 */
export const nextRevisionState = (order: { current_revision_no: number }) => ({
  current_revision_no: order.current_revision_no + 1,
  approved_revision_no: null as number | null,
  status: 'draft',
});

/** A decision is accepted once per revision; a second decision on the same revision is refused, not overwritten. */
export const assertRevisionOpenForDecision = (order: { current_revision_no: number }, revision_no: number, alreadyDecided: boolean): void => {
  if (revision_no !== order.current_revision_no) throw refusal(409, 'procurement.revision_superseded');
  if (alreadyDecided) throw refusal(409, 'procurement.revision_already_decided');
};
