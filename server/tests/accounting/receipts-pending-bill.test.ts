import type { Prisma } from '@prisma/client';
import { disconnectDb, prisma, seedReferenceRows } from '../setup/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import { createStockItem, createSupplier, issueSupplierBill, listReceiptsPendingBill, receiveStock } from '../../src/modules/accounting/costs.service';
import { localDayIn, openLocalBook } from '../../src/modules/accounting/local-book.service';

/**
 * #990: the bill step needs an entry point that survives a closed tab, a different person and the next morning.
 *
 * `listReceiptsPendingBill` is that list, and it is a quantity question rather than a flag: a supplier who invoices a
 * delivery in two goes is ordinary, the bill-line trigger allows it, and refuses only what would exceed the quantity that
 * arrived. So the list carries "12 of 20 billed", and a receipt stays on it until the last unit is billed.
 */
beforeAll(seedReferenceRows);
afterAll(disconnectDb);

const makeClinic = async (name: string) => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', timezone: 'Africa/Cairo', name } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
  const owner = await prisma.user.create({ data: {
    organization_id: organization.id, branch_id: branch.id,
    email: `${name.replace(/\s+/g, '-').toLowerCase()}@test.clinic`,
    password_hash: 'not-a-real-hash', first_name: 'Owner', last_name: 'User',
  } });
  return { organization, branch, owner };
};

const asClinic = <T>(organizationId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

describe('the receipts waiting for a supplier bill (#990)', () => {
  it('lists a receipt until a bill covers what arrived, and keeps a partly billed one with its remainder', async () => {
    const { organization, branch, owner } = await makeClinic('Pending bill clinic');
    const as = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => asClinic(organization.id, work);

    // The book opens first, the way the install does: a bill needs it, and a receipt received before it has no journal event to bill against.
    await as((tx) => openLocalBook(tx, { organizationId: organization.id, actorId: owner.id }));
    // The book's cutover day is the clinic's own day of installation, and nothing earlier can be captured against it - so the
    // receipt and the bills are dated from that day, not from a fixed one.
    const day = localDayIn(organization.timezone);
    const later = new Date(Date.parse(`${day}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
    const supplier = await as((tx) => createSupplier(tx, { organizationId: organization.id, actorId: owner.id, code: 'SUP-1', name: 'Supplier' }));
    const item = await as((tx) => createStockItem(tx, { organizationId: organization.id, actorId: owner.id, sku: 'GLOVE', name: 'Gloves', unit: 'box' }));
    const receipt = await as((tx) => receiveStock(tx, { organizationId: organization.id, actorId: owner.id, idempotencyKey: 'receipt-1', body: {
      supplier_id: supplier.id, branch_id: branch.id, receipt_number: 'GRN-1', received_on: day,
      lines: [{ item_id: item.id, quantity_milli: '20000', unit_cost_minor: '100' }],
    } }));

    // Nothing billed yet: the receipt is on the list, and it says how much is outstanding rather than only that it is.
    const before = (await as((tx) => listReceiptsPendingBill(tx, { organizationId: organization.id }))).items;
    expect(before.map((row) => row.id)).toEqual([receipt.id]);
    expect(before[0]).toMatchObject({ received_milli: '20000', billed_milli: '0', pending_milli: '20000' });

    // A bill for half of it leaves it on the list, with the other half outstanding.
    const line = receipt.lines[0];
    await as((tx) => issueSupplierBill(tx, { organizationId: organization.id, actorId: owner.id, idempotencyKey: 'bill-1', body: {
      receipt_id: receipt.id, supplier_number: 'INV-1', invoice_day: day, due_day: later,
      net_minor: '1000', tax_minor: '0',
      lines: [{ receipt_line_id: line.id, quantity_milli: '10000', net_minor: '1000', tax_minor: '0' }],
    } }));

    const partly = (await as((tx) => listReceiptsPendingBill(tx, { organizationId: organization.id }))).items;
    expect(partly.map((row) => row.id)).toEqual([receipt.id]);
    expect(partly[0]).toMatchObject({ received_milli: '20000', billed_milli: '10000', pending_milli: '10000' });
    expect(partly[0].lines[0]).toMatchObject({ quantity_milli: '20000', billed_milli: '10000' });

    // The second half takes it off the list entirely.
    await as((tx) => issueSupplierBill(tx, { organizationId: organization.id, actorId: owner.id, idempotencyKey: 'bill-2', body: {
      receipt_id: receipt.id, supplier_number: 'INV-2', invoice_day: day, due_day: later,
      net_minor: '1000', tax_minor: '0',
      lines: [{ receipt_line_id: line.id, quantity_milli: '10000', net_minor: '1000', tax_minor: '0' }],
    } }));

    expect(await as((tx) => listReceiptsPendingBill(tx, { organizationId: organization.id }))).toEqual({ items: [], total: 0 });
  });

  it('is empty for a clinic that has received nothing', async () => {
    const { organization } = await makeClinic('Nothing received clinic');
    expect(await asClinic(organization.id, (tx) => listReceiptsPendingBill(tx, { organizationId: organization.id }))).toEqual({ items: [], total: 0 });
  });
});
