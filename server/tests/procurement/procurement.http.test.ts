import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, bearer, loginAs } from '../setup/auth';

/**
 * 079 WP-18: the purchasing lifecycle over HTTP, and the read path it did not have.
 *
 * What these cases are for. T108/T109 merged as #737 with a domain test and no HTTP test, so nothing proved that a request
 * could be sent, quoted, compared, awarded, approved and committed through the routes a screen calls - or that the result
 * could be read back at all. The walk below is that proof, in order, against the real app and the real database.
 *
 * The two refusals are the ones a person meets. A request that has become an order is not cancellable (the order carries the
 * commitment, and cancelling that is T112's), and a second cancel of the same request is refused rather than repeated. The
 * cross-clinic read is the isolation check: another clinic's order id is a 404, not a permission error and never a row.
 *
 * The last case is the grant split the routes declare: `procurement:read` is Owner/Admin/Accountant and `procurement:prepare`
 * is Owner/Admin, so the accountant reads the order list and is refused the write.
 */
const seedClinic = async (email: string) => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `Purchasing ${email}`, email, phone: '+201000000050' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  const owner = await prisma.user.create({
    data: {
      organization_id: organization.id, branch_id: branch.id, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Owner', last_name: 'User', user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  return { organizationId: organization.id, branchId: branch.id, roles, ownerId: owner.id };
};

/** The supplier a quote names lives inside the clinic's book, so the fixture opens one the way the accounting path would. */
const seedBookAndSupplier = async (organizationId: string) => {
  const book = await prisma.accountingBook.create({
    data: {
      organization_id: organizationId, currency: 'SAR', minor_digits: 2, timezone: 'Asia/Riyadh', fiscal_start_month: 1,
      cutover_day: new Date('2026-01-01T00:00:00Z'), stock_method: 'fifo', activated_at: new Date(),
    },
  });
  const supplier = await prisma.accountingSupplier.create({
    data: { organization_id: organizationId, book_id: book.id, code: 'ACME', name: 'Acme Supplies' },
  });
  return { bookId: book.id, supplierId: supplier.id };
};

const createRequest = (token: string, lines = [{ description: 'Nitrile gloves', quantity_milli: '5000', unit: 'Box' }]) =>
  request(app).post('/api/v1/procurement/requests').set(bearer(token)).send({ currency: 'SAR', lines });

beforeAll(resetDb);
afterAll(disconnectDb);

describe('the purchasing lifecycle over HTTP (WP-18 T108/T109), and reading the order back', () => {
  it('walks a request to a committed order, and the order reads back with its revision, its line and its approval', async () => {
    const clinic = await seedClinic('purchasing-walk@test.clinic');
    const { bookId, supplierId } = await seedBookAndSupplier(clinic.organizationId);
    const token = await loginAs(app, 'purchasing-walk@test.clinic');

    const created = await createRequest(token);
    expect(created.status).toBe(201);
    const requestId = created.body.data.id as string;
    expect(created.body.data.reference).toMatch(/^PR-/);

    const detail = await request(app).get(`/api/v1/procurement/requests/${requestId}`).set(bearer(token));
    expect(detail.status).toBe(200);
    const requestLineId = detail.body.data.lines[0].id as string;

    expect((await request(app).post(`/api/v1/procurement/requests/${requestId}/submit`).set(bearer(token))).status).toBe(200);

    const quote = await request(app).post(`/api/v1/procurement/requests/${requestId}/quotes`).set(bearer(token)).send({
      book_id: bookId, supplier_ref: supplierId, supplier_name: 'Acme Supplies', currency: 'SAR', received_on: '2026-12-26',
      freight_minor: '0', discount_minor: '0',
      lines: [{ request_line_id: requestLineId, quantity_milli: '5000', unit_price_minor: '1200' }],
    });
    expect(quote.status).toBe(201);
    const quoteId = quote.body.data.id as string;

    const comparison = await request(app).get(`/api/v1/procurement/requests/${requestId}/quotes/comparison`).set(bearer(token));
    expect(comparison.status).toBe(200);
    expect(comparison.body.data[0].total_minor).toBe('6000');

    const order = await request(app).post(`/api/v1/procurement/requests/${requestId}/order`).set(bearer(token)).send({ quote_id: quoteId });
    expect(order.status).toBe(201);
    const orderId = order.body.data.id as string;
    expect(order.body.data.total_minor).toBe('6000');

    // The read path this branch adds: before it, the order id above was the last thing anyone saw of the document.
    const before = await request(app).get(`/api/v1/procurement/orders/${orderId}`).set(bearer(token));
    expect(before.status).toBe(200);
    expect(before.body.data).toMatchObject({ status: 'draft', current_revision_no: 1, approved_revision_no: null, committed_at: null });
    expect(before.body.data.revisions).toHaveLength(1);
    expect(before.body.data.revisions[0].lines).toHaveLength(1);
    expect(before.body.data.revisions[0].lines[0]).toMatchObject({
      description: 'Nitrile gloves', quantity_milli: '5000', unit: 'box', unit_price_minor: '1200', line_total_minor: '6000',
    });
    expect(before.body.data.approvals).toEqual([]);

    expect((await request(app).post(`/api/v1/procurement/orders/${orderId}/approval`).set(bearer(token))
      .send({ revision_no: 1, decision: 'approved' })).status).toBe(200);
    expect((await request(app).post(`/api/v1/procurement/orders/${orderId}/commit`).set(bearer(token))).status).toBe(200);

    const after = await request(app).get(`/api/v1/procurement/orders/${orderId}`).set(bearer(token));
    expect(after.status).toBe(200);
    expect(after.body.data.status).toBe('committed');
    expect(after.body.data.committed_at).not.toBeNull();
    expect(after.body.data.approvals[0]).toMatchObject({ revision_no: 1, decision: 'approved' });

    const list = await request(app).get('/api/v1/procurement/orders?status=committed').set(bearer(token));
    expect(list.status).toBe(200);
    expect(list.body.data.map((row: { id: string }) => row.id)).toEqual([orderId]);
    expect(list.body.data[0].revisions[0].revision_no).toBe(1);
  });

  it('writes a second revision on an approved order, and the new revision is not approved', async () => {
    // The same conversion bug lived here: `startRevision` declared BigInt inputs and the route sends digit strings, so
    // `quoteTotals` mixed `'2000' * '900'` with a BigInt and threw. This walks the path that would have hit it.
    const clinic = await seedClinic('purchasing-revision@test.clinic');
    const { bookId, supplierId } = await seedBookAndSupplier(clinic.organizationId);
    const token = await loginAs(app, 'purchasing-revision@test.clinic');

    const created = await createRequest(token);
    const requestId = created.body.data.id as string;
    const detail = await request(app).get(`/api/v1/procurement/requests/${requestId}`).set(bearer(token));
    const requestLineId = detail.body.data.lines[0].id as string;
    await request(app).post(`/api/v1/procurement/requests/${requestId}/submit`).set(bearer(token));
    const quote = await request(app).post(`/api/v1/procurement/requests/${requestId}/quotes`).set(bearer(token)).send({
      book_id: bookId, supplier_ref: supplierId, supplier_name: 'Acme Supplies', currency: 'SAR', received_on: '2026-12-26',
      freight_minor: '0', discount_minor: '0',
      lines: [{ request_line_id: requestLineId, quantity_milli: '5000', unit_price_minor: '1200' }],
    });
    const order = await request(app).post(`/api/v1/procurement/requests/${requestId}/order`).set(bearer(token)).send({ quote_id: quote.body.data.id });
    const orderId = order.body.data.id as string;
    await request(app).post(`/api/v1/procurement/orders/${orderId}/approval`).set(bearer(token)).send({ revision_no: 1, decision: 'approved' });

    const revision = await request(app).post(`/api/v1/procurement/orders/${orderId}/revisions`).set(bearer(token)).send({
      freight_minor: '100', discount_minor: '0',
      lines: [{ description: 'Nitrile gloves', quantity_milli: '2000', unit: 'Box', unit_price_minor: '900' }],
    });
    expect(revision.status).toBe(201);
    expect(revision.body.data).toMatchObject({ current_revision_no: 2, approved_revision_no: null, status: 'draft' });

    const after = await request(app).get(`/api/v1/procurement/orders/${orderId}`).set(bearer(token));
    expect(after.body.data.revisions).toHaveLength(2);
    expect(after.body.data.revisions[0].revision_no).toBe(2);
    // 2000 x 900 / 1000 = 1800, plus 100 freight, in integer minor units.
    expect(after.body.data.revisions[0].total_minor).toBe('1900');
    expect(after.body.data.revisions[0].lines[0].line_total_minor).toBe('1800');
    expect(after.body.data.approved_revision_no).toBeNull();
  });

  it('cancels a request that has no order, refuses a second cancel, and refuses to cancel one that became an order', async () => {
    const clinic = await seedClinic('purchasing-cancel@test.clinic');
    const { bookId, supplierId } = await seedBookAndSupplier(clinic.organizationId);
    const token = await loginAs(app, 'purchasing-cancel@test.clinic');

    const draft = await createRequest(token, [{ description: 'Composite', quantity_milli: '2000', unit: 'Syringe' }]);
    const draftId = draft.body.data.id as string;
    expect((await request(app).post(`/api/v1/procurement/requests/${draftId}/cancel`).set(bearer(token))).status).toBe(200);
    const reread = await request(app).get(`/api/v1/procurement/requests/${draftId}`).set(bearer(token));
    expect(reread.body.data.status).toBe('cancelled');
    // A cancelled request is refused a second cancel, not silently cancelled again.
    expect((await request(app).post(`/api/v1/procurement/requests/${draftId}/cancel`).set(bearer(token))).status).toBe(409);

    const live = await createRequest(token, [{ description: 'Etchant', quantity_milli: '1000', unit: 'Bottle' }]);
    const liveId = live.body.data.id as string;
    const liveDetail = await request(app).get(`/api/v1/procurement/requests/${liveId}`).set(bearer(token));
    await request(app).post(`/api/v1/procurement/requests/${liveId}/submit`).set(bearer(token));
    const quote = await request(app).post(`/api/v1/procurement/requests/${liveId}/quotes`).set(bearer(token)).send({
      book_id: bookId, supplier_ref: supplierId, supplier_name: 'Acme Supplies', currency: 'SAR', received_on: '2026-12-26',
      freight_minor: '0', discount_minor: '0',
      lines: [{ request_line_id: liveDetail.body.data.lines[0].id, quantity_milli: '1000', unit_price_minor: '2500' }],
    });
    expect(quote.status).toBe(201);
    expect((await request(app).post(`/api/v1/procurement/requests/${liveId}/order`).set(bearer(token))
      .send({ quote_id: quote.body.data.id })).status).toBe(201);
    expect((await request(app).post(`/api/v1/procurement/requests/${liveId}/cancel`).set(bearer(token))).status).toBe(409);
  });

  it('another clinic\'s order is a 404, not a row and not a permission error', async () => {
    const mine = await seedClinic('purchasing-mine@test.clinic');
    const theirs = await seedClinic('purchasing-theirs@test.clinic');
    const { bookId, supplierId } = await seedBookAndSupplier(theirs.organizationId);
    const theirToken = await loginAs(app, 'purchasing-theirs@test.clinic');

    const created = await createRequest(theirToken);
    const requestId = created.body.data.id as string;
    const detail = await request(app).get(`/api/v1/procurement/requests/${requestId}`).set(bearer(theirToken));
    await request(app).post(`/api/v1/procurement/requests/${requestId}/submit`).set(bearer(theirToken));
    const quote = await request(app).post(`/api/v1/procurement/requests/${requestId}/quotes`).set(bearer(theirToken)).send({
      book_id: bookId, supplier_ref: supplierId, supplier_name: 'Acme Supplies', currency: 'SAR', received_on: '2026-12-26',
      freight_minor: '0', discount_minor: '0',
      lines: [{ request_line_id: detail.body.data.lines[0].id, quantity_milli: '5000', unit_price_minor: '1200' }],
    });
    const order = await request(app).post(`/api/v1/procurement/requests/${requestId}/order`).set(bearer(theirToken))
      .send({ quote_id: quote.body.data.id });
    const theirOrderId = order.body.data.id as string;

    const myToken = await loginAs(app, 'purchasing-mine@test.clinic');
    expect(mine.organizationId).not.toBe(theirs.organizationId);
    expect((await request(app).get(`/api/v1/procurement/orders/${theirOrderId}`).set(bearer(myToken))).status).toBe(404);
    const myList = await request(app).get('/api/v1/procurement/orders').set(bearer(myToken));
    expect(myList.status).toBe(200);
    expect(myList.body.data).toEqual([]);
  });

  it('the accountant reads the order list and is refused the write', async () => {
    const clinic = await seedClinic('purchasing-roles@test.clinic');
    await prisma.user.create({
      data: {
        organization_id: clinic.organizationId, branch_id: clinic.branchId, email: 'purchasing-accountant@test.clinic',
        password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Account', last_name: 'User',
        user_roles: { create: [{ role_id: clinic.roles.accountant }] },
      },
    });
    const token = await loginAs(app, 'purchasing-accountant@test.clinic');

    expect((await request(app).get('/api/v1/procurement/orders').set(bearer(token))).status).toBe(200);
    expect((await request(app).get('/api/v1/procurement/requests').set(bearer(token))).status).toBe(200);
    // `procurement:prepare` is Owner/Admin: the accountant reads the lifecycle and does not start one.
    expect((await createRequest(token)).status).toBe(403);
  });
});
