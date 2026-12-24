import type { Prisma } from '@prisma/client';
import { activateAccountingBook } from './opening.service';
import { prepareBookSetup } from './book-setup.service';
import { findBookSetup } from './opening.repository';
import { STARTER_CHART } from './starter-chart';

/**
 * 079 WP-02 (#553): a local installation opens its books as part of the install.
 *
 * A clinic that runs its own installation has nobody to press *Prepare* before its first invoice: no accountant waiting on a cutover date, and no
 * platform administrator to hand it a chart. So the install does what the setup screen would do, with the same chart and zero opening balances,
 * and the clinic's own opening balances stay its own to post (which is what #129 intends). The *Finish setup* item about the book then describes
 * something that is already true instead of asking for a step nobody can take.
 *
 * **Idempotent, because every clinic we ship to will reinstall or update.** The decision is made from the database, not from a marker file:
 *
 * - a book exists and is activated: nothing is written at all, and the call answers `created: false, activated: false`;
 * - a book exists and is not activated (a clinic that prepared it and stopped): it is activated with zero opening balances and no second chart is
 *   created, because the chart belongs to the book that already exists;
 * - no book: the starter chart is prepared and the book is activated in the same transaction.
 *
 * `prepareBookSetup` is itself guarded (it returns the existing setup when the chart, cutover day, fiscal month and stock method match, and refuses
 * with a conflict when they differ), so two installers racing cannot leave two charts behind: the second one finds the first one's book.
 */
export interface OpenLocalBookResult {
  bookId: string;
  /** True only when this call created the book and its chart. */
  created: boolean;
  /** True only when this call activated it. */
  activated: boolean;
}

/** The clinic's own calendar day, so a cutover day is never the previous or next day for a clinic east or west of the server. */
export const localDayIn = (timezone: string, now: Date = new Date()): string => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
};

export async function openLocalBook(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; actorId: string; now?: Date },
): Promise<OpenLocalBookResult> {
  const existing = await findBookSetup(tx, input.organizationId);
  if (existing) {
    if (existing.activated_at) return { bookId: existing.id, created: false, activated: false };
    // A row with no chart was created by stock before the clinic bought bookkeeping (079 WP-15 T098-02). Activating it as it stands
    // would give the clinic an activated book with no accounts - a book that looks initialised to every later check and posts
    // nowhere. The setup is completed first, then activated.
    if (existing.accounts.length === 0) {
      const organization = await tx.organization.findUnique({ where: { id: input.organizationId }, select: { timezone: true } });
      if (!organization) throw new Error('openLocalBook: no such organisation');
      await prepareBookSetup(tx, input.organizationId, input.actorId, {
        cutover_day: localDayIn(organization.timezone, input.now),
        fiscal_start_month: existing.fiscal_start_month,
        stock_method: existing.stock_method,
        accounts: [...STARTER_CHART],
      });
      await activateAccountingBook(tx, {
        organizationId: input.organizationId, bookId: existing.id, actorId: input.actorId, lines: [], items: [],
      });
      return { bookId: existing.id, created: true, activated: true };
    }
    await activateAccountingBook(tx, {
      organizationId: input.organizationId, bookId: existing.id, actorId: input.actorId, lines: [], items: [],
    });
    return { bookId: existing.id, created: false, activated: true };
  }

  const organization = await tx.organization.findUnique({
    where: { id: input.organizationId },
    select: { timezone: true },
  });
  if (!organization) throw new Error('openLocalBook: no such organisation');

  const book = await prepareBookSetup(tx, input.organizationId, input.actorId, {
    cutover_day: localDayIn(organization.timezone, input.now),
    // January and moving average are the two answers that change nothing a clinic cannot change later, and both are visible on the setup screen.
    // A cutover day is the one value that cannot be guessed, so it is the clinic's own day of installation rather than the server's UTC date.
    fiscal_start_month: 1,
    stock_method: 'moving_average',
    accounts: [...STARTER_CHART],
  });

  await activateAccountingBook(tx, {
    organizationId: input.organizationId, bookId: book.id, actorId: input.actorId, lines: [], items: [],
  });
  return { bookId: book.id, created: true, activated: true };
}
