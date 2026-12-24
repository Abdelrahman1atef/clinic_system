import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { changeCurrency } from '../../shared/currency-lock';
import { minorDigits } from '../../shared/currency-units';
import { AppError, conflict, notFound } from '../../shared/errors';
import { describe, recordWithin } from '../audit/audit.service';
import { lockSourceEvent, markSourcePosted } from './accounting.repository';
import { captureAccountingSource, postAccountingSource, type PostingLine } from './accounting.service';
import { isBalancedJournal } from './journal-math';
import { activateBook, findOpeningBook, openingAccounts } from './opening.repository';
import { buildStockOpening, stockOpeningFromEvent } from './stock-opening.service';

interface OpeningItem {
  sourceKind: string;
  sourceId: string;
  accountId: string;
  branchId: string;
  signedMinor: bigint;
}

interface OpeningInput {
  organizationId: string;
  bookId: string;
  actorId: string;
  lines: readonly PostingLine[];
  items: readonly OpeningItem[];
}

const invalidOpening = () => new AppError(422, 'errors.validation_error');
const dimensionKey = (accountId: string, branchId: string) => JSON.stringify([accountId, branchId]);

async function reconcileOpening(tx: Prisma.TransactionClient, input: OpeningInput) {
  const { organizationId, bookId, lines, items } = input;
  if (lines.length && !isBalancedJournal(lines)) throw invalidOpening();

  const accountIds = [...new Set(lines.map(({ accountId }) => accountId))];
  const accounts = await openingAccounts(tx, organizationId, bookId, accountIds);
  if (accounts.length !== accountIds.length || accounts.some(({ type }) => type === 'revenue' || type === 'expense')) {
    throw invalidOpening();
  }
  const controlIds = new Set(accounts.filter(({ is_control }) => is_control).map(({ id }) => id));
  const controls = new Map<string, bigint>();
  for (const { accountId, branchId, debitMinor, creditMinor } of lines) {
    if (!controlIds.has(accountId)) continue;
    const key = dimensionKey(accountId, branchId);
    controls.set(key, (controls.get(key) ?? 0n) + debitMinor - creditMinor);
  }

  const sources = new Set<string>();
  for (const { accountId, branchId, sourceId, sourceKind, signedMinor } of items) {
    const source = JSON.stringify([sourceKind, sourceId]);
    const key = dimensionKey(accountId, branchId);
    const remaining = controls.get(key);
    if (!sourceId.trim() || !sourceKind.trim() || sources.has(source) || remaining === undefined || signedMinor === 0n) {
      throw invalidOpening();
    }
    sources.add(source);
    controls.set(key, remaining - signedMinor);
  }
  if ([...controls.values()].some((amount) => amount !== 0n)) throw invalidOpening();
}

/** Activates a prepared chart and posts the reconciled opening in the caller's tenant transaction. */
export async function activateAccountingBook(tx: Prisma.TransactionClient, input: OpeningInput) {
  const { organizationId, bookId, actorId, lines, items } = input;
  await changeCurrency(tx, organizationId);
  const book = await findOpeningBook(tx, organizationId, bookId);
  if (!book) throw notFound();

  // The stock the clinic kept before it had a book is part of this opening, not a second one (T122-02, #632). On a first activation it
  // is read from the balances; on a replay it is read back out of the event that already posted, so the payload stays identical.
  const stock = book.activated_at
    ? await stockOpeningFromEvent(tx, { organizationId, bookId })
    : await buildStockOpening(tx, { organizationId, bookId });
  if (stock.items.length && stock.inventoryAccountId && lines.some(({ accountId }) => accountId === stock.inventoryAccountId)) {
    // The clinic entered inventory by hand in the same opening that carries the stock it holds. Posting both would count it twice.
    throw conflict('accounting.stock_opening_already_entered');
  }
  const opening = {
    lines: [...lines, ...stock.lines],
    items: [...items, ...stock.items],
  };

  const payload = {
    lines: opening.lines.map(({ accountId, branchId, debitMinor, creditMinor }) => ({
      accountId, branchId, debitMinor: debitMinor.toString(), creditMinor: creditMinor.toString(),
    })),
    items: opening.items.map(({ accountId, branchId, sourceKind, sourceId, signedMinor }) => ({
      accountId, branchId, sourceKind, sourceId, signedMinor: signedMinor.toString(),
    })),
  };
  const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const event = await captureAccountingSource(tx, {
    organization_id: organizationId, book_id: bookId, source_kind: 'book', source_id: bookId,
    event_kind: 'opening', source_version: 1, effective_day: book.cutover_day, payload, payload_hash: payloadHash,
  });
  if (book.activated_at) {
    if (event.status !== 'posted') throw conflict();
    const posted = await lockSourceEvent(tx, organizationId, bookId, event.id);
    return { journalId: posted?.journals[0]?.id ?? null, replayed: true };
  }
  if (book.currency !== book.organization.currency || book.minor_digits !== minorDigits(book.currency) ||
      book.timezone !== book.organization.timezone) throw conflict();

  await reconcileOpening(tx, { ...input, lines: opening.lines, items: opening.items });
  const postingMonth = `${book.cutover_day.toISOString().slice(0, 7)}-01`;
  await activateBook(tx, organizationId, bookId, new Date(postingMonth));
  let journalId: string | null = null;
  if (opening.lines.length) {
    ({ journalId } = await postAccountingSource(tx, {
      organizationId, bookId, eventId: event.id, payloadHash, postingMonth, actorId, lines: opening.lines,
    }));
  } else {
    await markSourcePosted(tx, organizationId, bookId, event.id);
  }
  await recordWithin(tx, {
    organization_id: organizationId, user_id: actorId, action: 'update', entity_type: 'accounting_book', entity_id: bookId,
    description: describe('update', 'accounting_book', bookId),
    changes: { opening_event_id: { before: null, after: event.id } },
  });
  return { journalId, replayed: false };
}
