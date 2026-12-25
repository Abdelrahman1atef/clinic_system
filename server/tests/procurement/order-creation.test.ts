import bcrypt from 'bcryptjs';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { withRequestOrganization } from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { createSupplier } from '../../src/modules/accounting/costs.service';
import * as procurement from '../../src/modules/procurement/procurement.service';

/**
 * 079 WP-18 T109 (G62, OD-24): awarding a quote and creating the order.
 *
 * What is proven: the order, its first revision, the request's award and the audit entries land together; awarding twice is refused
 * with the request already converted; a quote from another request is refused by name rather than accepted; a request with no
 * quotes cannot be awarded; and a draft that was never sent cannot become an order. Each refusal is asserted by its key, because
 * the point of a named refusal is that the screen can say something specific.
 *
 * Every service call runs inside `inOrg`: the services open their own transaction, but `withRequestOrganization` refuses unless the
 * organisation is the one in the ambient context, so the context is put in place here rather than bypassed.
 */
const seedClinic = async (email: string): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: `Award ${email}`, email, phone: '+201550000002' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  const user = await prisma.user.create({
    data: {
      organization_id: organization.id, branch_id: branch.id, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Owner', last_name: 'User', user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  return { organizationId: organization.id, branchId: branch.id, roleId: roles.owner, userId: user.id, roles };
};

const inOrg = <T,>(organizationId: string, work: (tx: Parameters<Parameters<typeof withRequestOrganization>[1]>[0]) => Promise<T>) =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

/**
 * A supplier, whose code is a parameter: the unique key is (organization_id, book_id, code), and a test that seeds two requests in
 * one clinic seeds two suppliers in the same book, so a fixed code fails the unique constraint inside createSupplier before the
 * refusal under test is ever reached.
 */
const seedSupplier = async (org: SeededContext, code = 'SUP-1') =>
  inOrg(org.organizationId, (tx) => createSupplier(tx, { organizationId: org.organizationId, actorId: org.userId, code, name: `Cairo Medical Supply ${code}` }));

const seedSubmittedRequestWithQuote = async (org: SeededContext, unitPrice = 1200n, supplierCode = 'SUP-1') => {
  const supplier = await seedSupplier(org, supplierCode);
  const request = await inOrg(org.organizationId, () => procurement.create(
    { currency: 'EGP', lines: [{ description: 'Nitrile gloves', quantity_milli: 5000n, unit: 'box' }] },
    org.organizationId,
    org.userId,
  ));
  await inOrg(org.organizationId, () => procurement.submit(request.id, org.organizationId, org.userId));
  const [line] = await prisma.procurementRequestLine.findMany({ where: { request_id: request.id } });
  const quote = await inOrg(org.organizationId, () => procurement.recordQuote(request.id, {
    book_id: supplier.book_id, supplier_ref: supplier.id, supplier_name: 'Cairo Medical Supply', currency: 'EGP',
    freight_minor: 500n, discount_minor: 0n, received_on: new Date('2026-12-25'),
    lines: [{ request_line_id: line.id, quantity_milli: 5000n, unit_price_minor: unitPrice }],
  }, org.organizationId, org.userId));
  return { request, quote, line, supplier };
};

beforeEach(async () => { await resetDb(); });
afterAll(async () => { await disconnectDb(); });

describe('awarding a quote (T109)', () => {
  it('writes the order, revision 1, the request award and the audit entries in one step', async () => {
    const org = await seedClinic('award-create@test.clinic');
    const { request, quote, supplier } = await seedSubmittedRequestWithQuote(org);

    const created = await inOrg(org.organizationId, () => procurement.createOrder(request.id, { quote_id: quote.id }, org.organizationId, org.userId));

    // The book is read off the quote's row, not off recordQuote's response: the response answers with what the caller just sent,
    // and a client has no reason to be told the book it named.
    const quoteRow = await prisma.procurementQuote.findUniqueOrThrow({ where: { id: quote.id } });
    const order = await prisma.procurementOrder.findUniqueOrThrow({ where: { id: created.id } });
    expect(order).toMatchObject({
      request_id: request.id, supplier_ref: quote.supplier_ref, book_id: quoteRow.book_id,
      currency: 'EGP', status: 'draft', current_revision_no: 1, approved_revision_no: null,
    });
    expect(order.book_id).toBe(supplier.book_id);

    const revision = await prisma.procurementOrderRevision.findFirstOrThrow({ where: { order_id: order.id, revision_no: 1 } });
    // 5 boxes at 12.00 plus 5.00 freight, in minor units, computed once at the line and once at the total.
    expect(revision.subtotal_minor).toBe(6000n);
    expect(revision.total_minor).toBe(6500n);
    const revisionLine = await prisma.procurementOrderRevisionLine.findFirstOrThrow({ where: { revision_id: revision.id } });
    expect(revisionLine).toMatchObject({ description: 'Nitrile gloves', unit: 'box', quantity_milli: 5000n, unit_price_minor: 1200n, line_total_minor: 6000n });

    const awarded = await prisma.procurementRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(awarded.status).toBe('converted');
    expect(awarded.awarded_quote_id).toBe(quote.id);

    // The whole lifecycle of this request is pinned here, not just the award: the create, the submit and the award are three rows
    // on one entity, and what tells them apart is what each recorded - the create has no before-status, the submit moved
    // draft->submitted, the award moved submitted->converted and named the quote it awarded. Filtering the query down to the two
    // update rows would have hidden the create, so the assertion covers all three and stays an exact list.
    const requestEntries = await prisma.auditLog.findMany({
      where: { organization_id: org.organizationId, entity_type: 'procurement_request', entity_id: request.id },
      orderBy: { created_at: 'asc' },
    });
    const transitions = requestEntries.map((entry) => {
      const changes = entry.changes as { status?: { before?: string | null; after?: string }; awarded_quote_id?: { after?: string } };
      const before = changes.status?.before ?? 'none';
      return `${entry.action}:${before}->${changes.status?.after}${changes.awarded_quote_id ? `:${changes.awarded_quote_id.after}` : ''}`;
    });
    expect(transitions).toEqual(['create:none->draft', 'update:draft->submitted', `update:submitted->converted:${quote.id}`]);

    // And the order's own row is exactly one, with the revision it created.
    const orderEntries = await prisma.auditLog.findMany({ where: { organization_id: org.organizationId, entity_type: 'procurement_order', entity_id: order.id } });
    expect(orderEntries).toHaveLength(1);
    expect(orderEntries[0].action).toBe('create');
    expect((orderEntries[0].changes as { revision_no?: { after?: number } }).revision_no?.after).toBe(1);
  });

  it('refuses a second award with request_already_converted, and writes no second order', async () => {
    const org = await seedClinic('award-twice@test.clinic');
    const { request, quote } = await seedSubmittedRequestWithQuote(org);
    await inOrg(org.organizationId, () => procurement.createOrder(request.id, { quote_id: quote.id }, org.organizationId, org.userId));

    await expect(inOrg(org.organizationId, () => procurement.createOrder(request.id, { quote_id: quote.id }, org.organizationId, org.userId)))
      .rejects.toMatchObject({ messageKey: 'procurement.request_already_converted', status: 409 });
    await expect(prisma.procurementOrder.count({ where: { request_id: request.id } })).resolves.toBe(1);
  });

  it("refuses a quote that belongs to another request with quote_other_request", async () => {
    const org = await seedClinic('award-other-quote@test.clinic');
    const first = await seedSubmittedRequestWithQuote(org);
    const second = await seedSubmittedRequestWithQuote(org, 1200n, 'SUP-2');

    await expect(inOrg(org.organizationId, () => procurement.createOrder(first.request.id, { quote_id: second.quote.id }, org.organizationId, org.userId)))
      .rejects.toMatchObject({ messageKey: 'procurement.quote_other_request', status: 422 });
  });

  it('refuses a request with no quotes with request_has_no_quotes', async () => {
    const org = await seedClinic('award-no-quotes@test.clinic');
    const request = await inOrg(org.organizationId, () => procurement.create(
      { currency: 'EGP', lines: [{ description: 'Gauze', quantity_milli: 1000n, unit: 'pack' }] },
      org.organizationId, org.userId,
    ));
    await inOrg(org.organizationId, () => procurement.submit(request.id, org.organizationId, org.userId));

    await expect(inOrg(org.organizationId, () => procurement.createOrder(request.id, { quote_id: '00000000-0000-4000-8000-000000000000' }, org.organizationId, org.userId)))
      .rejects.toMatchObject({ messageKey: 'procurement.request_has_no_quotes', status: 422 });
  });

  it('refuses a draft that was never sent with request_not_awardable', async () => {
    const org = await seedClinic('award-draft@test.clinic');
    const { request, quote } = await seedSubmittedRequestWithQuote(org);
    // Back to draft: the guard is about the request's state, not about how it got there.
    await prisma.procurementRequest.update({ where: { id: request.id }, data: { status: 'draft' } });

    await expect(inOrg(org.organizationId, () => procurement.createOrder(request.id, { quote_id: quote.id }, org.organizationId, org.userId)))
      .rejects.toMatchObject({ messageKey: 'procurement.request_not_awardable', status: 409 });
  });
});
