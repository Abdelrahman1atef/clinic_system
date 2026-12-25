import bcrypt from 'bcryptjs';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { withRequestOrganization } from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { createSupplier } from '../../src/modules/accounting/costs.service';
import * as procurement from '../../src/modules/procurement/procurement.service';

/**
 * 079 WP-18 T108 (G62, and the item-register unit contract in #748): a line says what unit it was entered in, and that unit is
 * stored in one canonical form.
 *
 * What is proven: a quote that omits the unit inherits the unit of the request line it answers and stores it normalised;
 * `unit_assumed_lines` names exactly the lines that inherited one and no others; and a unit sent as ' Box ' is stored as 'box'
 * on the request, quote and revision line tables - the three write paths that carry a unit.
 *
 * Every service call runs inside `inOrg`: the services open their own transaction, but `withRequestOrganization` refuses unless
 * the organisation is the one in the ambient context, so the context is put in place here rather than bypassed.
 */
const seedClinic = async (email: string): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: `Procurement ${email}`, email, phone: '+201550000001' } });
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

/** A supplier, which is also the book the quote's foreign key resolves inside. */
const seedSupplier = async (org: SeededContext) =>
  inOrg(org.organizationId, (tx) =>
    createSupplier(tx, { organizationId: org.organizationId, actorId: org.userId, code: 'SUP-1', name: 'Cairo Medical Supply' }));

const seedRequest = async (org: SeededContext, units: string[]) => {
  const request = await inOrg(org.organizationId, () => procurement.create(
    { currency: 'EGP', lines: units.map((unit, index) => ({ description: `Line ${index + 1}`, quantity_milli: 5000n, unit })) },
    org.organizationId,
    org.userId,
  ));
  const lines = await prisma.procurementRequestLine.findMany({ where: { request_id: request.id }, orderBy: { line_number: 'asc' } });
  return { request, lines };
};

beforeEach(async () => { await resetDb(); });
afterAll(async () => { await disconnectDb(); });

describe('the unit on a purchasing line', () => {
  it("a quote line that omits its unit inherits the request line's, stored normalised", async () => {
    const org = await seedClinic('units-inherit@test.clinic');
    const supplier = await seedSupplier(org);
    const { request, lines } = await seedRequest(org, [' Box ']);

    await inOrg(org.organizationId, () => procurement.recordQuote(request.id, {
      book_id: supplier.book_id, supplier_ref: supplier.id, supplier_name: 'Cairo Medical Supply', currency: 'EGP',
      freight_minor: 0n, discount_minor: 0n, received_on: new Date('2026-12-25'),
      lines: [{ request_line_id: lines[0].id, quantity_milli: 5000n, unit_price_minor: 1200n }],
    }, org.organizationId, org.userId));

    const quoteLine = await prisma.procurementQuoteLine.findFirstOrThrow({ where: { request_line_id: lines[0].id } });
    // The request line stored ' Box ' as 'box', and the quote line that inherited it holds the same canonical string.
    expect(lines[0].unit).toBe('box');
    expect(quoteLine.unit).toBe('box');
  });

  it('unit_assumed_lines names exactly the lines that inherited a unit, and none that did not', async () => {
    const org = await seedClinic('units-assumed@test.clinic');
    const supplier = await seedSupplier(org);
    const { request, lines } = await seedRequest(org, ['box', 'pack']);

    const recorded = await inOrg(org.organizationId, () => procurement.recordQuote(request.id, {
      book_id: supplier.book_id, supplier_ref: supplier.id, supplier_name: 'Cairo Medical Supply', currency: 'EGP',
      freight_minor: 0n, discount_minor: 0n, received_on: new Date('2026-12-25'),
      lines: [
        { request_line_id: lines[0].id, quantity_milli: 5000n, unit_price_minor: 1200n, unit: 'PACK' },
        { request_line_id: lines[1].id, quantity_milli: 1000n, unit_price_minor: 900n },
      ],
    }, org.organizationId, org.userId));

    expect(recorded.unit_assumed_lines).toBe(1);
    expect(recorded.lines).toEqual([
      expect.objectContaining({ request_line_id: lines[0].id, unit: 'pack', unit_assumed: false }),
      expect.objectContaining({ request_line_id: lines[1].id, unit: 'pack', unit_assumed: true }),
    ]);
  });

  it("a unit sent as ' Box ' is stored as 'box' on the request, quote and revision line tables", async () => {
    const org = await seedClinic('units-canonical@test.clinic');
    const supplier = await seedSupplier(org);
    const { request, lines } = await seedRequest(org, [' Box ']);

    // The order is created the way the product creates one - through the award - and not hand-built with no revisions. An order
    // with current_revision_no 0 is a state the product cannot produce: createOrder always writes revision 1 and sets the counter
    // to 1, and procurement_orders_revision_positive_check refuses anything below 1 at the database. The write under test here is
    // the revision, so the second revision is what carries the ' Box '.
    await inOrg(org.organizationId, () => procurement.submit(request.id, org.organizationId, org.userId));
    const quote = await inOrg(org.organizationId, () => procurement.recordQuote(request.id, {
      book_id: supplier.book_id, supplier_ref: supplier.id, supplier_name: 'Cairo Medical Supply', currency: 'EGP',
      freight_minor: 0n, discount_minor: 0n, received_on: new Date('2026-12-25'),
      lines: [{ request_line_id: lines[0].id, quantity_milli: 5000n, unit_price_minor: 1200n }],
    }, org.organizationId, org.userId));
    const order = await inOrg(org.organizationId, () => procurement.createOrder(request.id, { quote_id: quote.id }, org.organizationId, org.userId));
    await inOrg(org.organizationId, () => procurement.startRevision(order.id, {
      lines: [{ description: 'Line 1', quantity_milli: 5000n, unit: ' Box ', unit_price_minor: 1200n }],
      freight_minor: 0n, discount_minor: 0n,
    }, org.organizationId, org.userId));

    const [requestLine] = await prisma.procurementRequestLine.findMany({ where: { request_id: request.id } });
    const quoteLine = await prisma.procurementQuoteLine.findFirstOrThrow({ where: { request_line_id: lines[0].id } });
    const revision = await prisma.procurementOrderRevision.findFirstOrThrow({ where: { order_id: order.id, revision_no: 2 } });
    const revisionLine = await prisma.procurementOrderRevisionLine.findFirstOrThrow({ where: { revision_id: revision.id } });

    expect([requestLine.unit, quoteLine.unit, revisionLine.unit]).toEqual(['box', 'box', 'box']);
  });
});
