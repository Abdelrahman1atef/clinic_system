import fs from 'fs';
import path from 'path';
import { compute } from '../../src/modules/entitlement/entitlement.service';

/**
 * 079 WP-07 T070-01 (COMM-05): a refund, and what it can and cannot take back.
 *
 * COMM-05 asks that "a refund revokes only the line it names". That is now true of one path and still false of the other, and the difference is worth stating
 * precisely:
 *
 *  - **A line refund revokes.** T141-01's `store-sale.service.ts` writes a grant that names the invoice line that bought it (`origin: 'purchase'`,
 *    `origin_ref: <line id>`), and `POST /platform/platform-invoice-lines/:id/refund` reads the grants for that line - walking each chain to its live head -
 *    and revokes them. #1219's first two requirements are met there.
 *  - **A payment refund does not.** `refundUnapplied` and the console's `POST /platform-payments/:id/refund` still refund money and touch no grant: a payment
 *    can cover several lines, so a refund that names a payment cannot say which capability it bought. That is what remains open on #1219, and this file says so
 *    rather than implying the gap is closed.
 *
 * The cases below are the checkable half: a capability moves when its grant moves, the purchase writes the link, and the payment-level path does not.
 */
const SERVER = path.resolve(__dirname, '../..');
const source = (relative: string): string => fs.readFileSync(path.join(SERVER, relative), 'utf8');
const NOW = new Date('2026-10-15T12:00:00Z');
const DENTISTRY = { slug: 'dentistry', module_keys: ['dental.chart', 'dental.perio', 'dental.perio.research'] };
/** A plan that does not sell `dental.chart`, so the only way the key can arrive is a grant. */
const PLAN = ['core.patients', 'core.scheduling', 'core.encounters', 'core.admin', 'core.billing'];

describe('a refund and the capability behind it (T070-01)', () => {
  it('entitles a purchased capability while the grant is live, and withholds it when the grant goes', () => {
    const withGrant = compute({ planKeys: PLAN, overrides: [], specialties: [DENTISTRY], flags: [], grants: [{ key: 'dental.chart', ends_at: null }] }, NOW);
    expect(withGrant.modules).toContain('dental.chart');
    expect(withGrant.sources['dental.chart']?.stage).toBe('grants');

    // The grant is the purchase: take it away and the capability goes with it, whether the plan ever sold it or not.
    const without = compute({ planKeys: PLAN, overrides: [], specialties: [DENTISTRY], flags: [], grants: [] }, NOW);
    expect(without.modules).not.toContain('dental.chart');
  });

  it('writes the link on the grant at purchase, and revokes by it at a line refund', () => {
    // The purchase names the line it was bought by. A grant with no `origin_ref` is a capability with no purchase behind it, which is what #1219 was about.
    const sale = source('src/modules/platform-billing/store-sale.service.ts');
    expect(sale).toMatch(/origin: 'purchase'/);
    expect(sale).toMatch(/origin_ref: row\.id/);

    // The writer takes it: `replaceGrant` has carried the column all along, and `replaceGrants` writes a sale's grants in one transaction.
    const writer = source('src/modules/entitlement/entitlement.repository.ts');
    expect(writer).toMatch(/export const replaceGrant/);
    expect(writer).toMatch(/origin_ref\?: string \| null/);
    expect(writer).toMatch(/export const replaceGrants/);
    // And the refund finds them by it, walking each chain to the live head rather than revoking the row that merely names the line.
    expect(writer).toMatch(/export const liveHeadsFrom/);
    expect(sale).toMatch(/liveHeadsFrom/);

    // The other half of #1219 is still open, and this is the line that says so: a payment-level refund touches no grant, because a payment can cover several
    // lines and so cannot name the capability it bought. The day that changes, this assertion fails and the case becomes the real payment-refund case.
    expect(source('src/modules/subscription/subscription.service.ts')).not.toMatch(/replaceGrant|featureGrant|feature_grants/);
  });
});
