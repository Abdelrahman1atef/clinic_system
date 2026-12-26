import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, bearer, loginAs } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import { createBranch } from '../../src/modules/branch/branch.service';
import * as warehouse from '../../src/modules/warehouse/warehouse.service';

/**
 * 079 WP-16 T100-01 (G58, FR-060, INV-01): a branch holds warehouses, a warehouse holds storage locations, and stock says where it is.
 *
 * What these cases are for. Two rules are enforced in the service rather than the database - one default warehouse per branch, one default
 * location per warehouse - because the flag is what a partial unique index would express and Prisma cannot declare a predicate. A rule enforced
 * in code is a rule that needs a test, or the next reader has to take the comment's word for it. So: a second default is refused by clearing the
 * first, the first warehouse of a branch is its default whether or not the caller said so, and a branch created after this table existed gets its
 * store in the same transaction that creates the branch.
 *
 * The last case is the one that would have caught the defect this package is about: a branch with no warehouse is a branch T101 cannot allocate
 * into, and the migration only backfilled the branches that existed when it ran.
 */
const seedClinic = async (email: string) => {
  const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: `Stores ${email}`, email, phone: '+201000000040' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  await prisma.user.create({
    data: {
      organization_id: organization.id, branch_id: branch.id, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Owner', last_name: 'User', user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  return { organizationId: organization.id, branchId: branch.id };
};

const asClinic = <T,>(organizationId: string, work: () => Promise<T>) => runAsOrganization(organizationId, work);

beforeAll(resetDb);
afterAll(disconnectDb);

describe('a branch holds warehouses and a warehouse holds locations (T100-01)', () => {
  it('creates a warehouse in a branch, and lists it with its location count', async () => {
    const org = await seedClinic('stores-create@test.clinic');
    const actor = { id: '00000000-0000-4000-8000-0000000000aa', organization_id: org.organizationId };
    const meta = { ip_address: null, user_agent: null };

    const created = await asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: 'COLD', name: 'Cold room' }, actor, meta));
    expect({ code: created.code, name: created.name, is_default: created.is_default }).toEqual({ code: 'COLD', name: 'Cold room', is_default: true });

    const listed = await asClinic(org.organizationId, () => warehouse.list(actor, org.branchId));
    expect(listed.items.map((w) => ({ code: w.code, locations: w.location_count }))).toEqual([{ code: 'COLD', locations: 0 }]);
  });

  it('refuses a duplicate code inside the same branch, and allows it in another branch', async () => {
    const org = await seedClinic('stores-duplicate@test.clinic');
    const actor = { id: '00000000-0000-4000-8000-0000000000aa', organization_id: org.organizationId };
    const meta = { ip_address: null, user_agent: null };
    // A new branch already carries the MAIN store the creation path gives it, so the code that proves the scoping is one nobody auto-creates.
    const second = await asClinic(org.organizationId, () => createBranch({ name: 'Second', code: 'SECOND' }, org.organizationId));

    await asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: 'COLD', name: 'Cold room' }, actor, meta));
    const duplicate = await asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: 'COLD', name: 'Another cold room' }, actor, meta))
      .then(() => null, (error: Error) => error);
    expect(duplicate?.message).toMatch(/warehouse_code_taken/);

    // The same code in a different branch is a different place, which is why the unique index is scoped by branch.
    const other = await asClinic(org.organizationId, () => warehouse.create({ branch_id: second.id, code: 'COLD', name: 'Second cold room' }, actor, meta));
    expect(other.branch_id).toBe(second.id);
  });

  it('keeps one default warehouse per branch: setting a second clears the first', async () => {
    const org = await seedClinic('stores-default@test.clinic');
    const actor = { id: '00000000-0000-4000-8000-0000000000aa', organization_id: org.organizationId };
    const meta = { ip_address: null, user_agent: null };

    const first = await asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: 'A', name: 'A' }, actor, meta));
    const second = await asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: 'B', name: 'B' }, actor, meta));
    expect({ first: first.is_default, second: second.is_default }).toEqual({ first: true, second: false });

    await asClinic(org.organizationId, () => warehouse.setDefault(second.id, actor, meta));
    const defaults = await prisma.warehouse.findMany({ where: { branch_id: org.branchId, is_default: true }, select: { code: true } });
    expect(defaults.map((w) => w.code)).toEqual(['B']);
  });

  it('two administrators moving the default at the same moment leave one default, not two', async () => {
    const org = await seedClinic('stores-concurrent@test.clinic');
    const actor = { id: '00000000-0000-4000-8000-0000000000aa', organization_id: org.organizationId };
    const meta = { ip_address: null, user_agent: null };

    const a = await asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: 'A', name: 'A' }, actor, meta));
    const b = await asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: 'B', name: 'B' }, actor, meta));

    // The two statements that carry the rule - clear the others, set this one - are only atomic together if nothing interleaves between them.
    // Without the advisory lock this pair leaves both A and B marked default: each transaction clears what it can see and sets its own.
    await Promise.all([
      asClinic(org.organizationId, () => warehouse.setDefault(a.id, actor, meta)),
      asClinic(org.organizationId, () => warehouse.setDefault(b.id, actor, meta)),
    ]);

    const defaults = await prisma.warehouse.findMany({ where: { branch_id: org.branchId, is_default: true }, select: { code: true } });
    expect(defaults).toHaveLength(1);
  });

  it('two concurrent creates that both ask to be the default leave one default, not two', async () => {
    const org = await seedClinic('stores-concurrent-create@test.clinic');
    const actor = { id: '00000000-0000-4000-8000-0000000000aa', organization_id: org.organizationId };
    const meta = { ip_address: null, user_agent: null };

    // The rule spans three statements - is this the branch's first, clear the previous default, insert - and the set-default case above only walks
    // the path that takes the lock. This walks the create path: eight creates that each ask to be the default, all in flight at once. Without the
    // per-branch lock and the transaction around those three statements, several read "no default" before any of them commits, clear nothing and
    // insert themselves as the default - eight defaults in one branch, which is the state the rule exists to prevent.
    const created = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: `C${i}`, name: `C${i}`, is_default: true }, actor, meta))
      )
    );
    expect(created).toHaveLength(8);
    const defaults = await prisma.warehouse.findMany({ where: { branch_id: org.branchId, is_default: true }, select: { code: true } });
    expect(defaults).toHaveLength(1);
  });

  it('a create holds the branch lock, so a reader never sees the branch without a default', async () => {
    const org = await seedClinic('stores-create-lock@test.clinic');
    const actor = { id: '00000000-0000-4000-8000-0000000000aa', organization_id: org.organizationId };
    const meta = { ip_address: null, user_agent: null };
    const first = await asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: 'A', name: 'A' }, actor, meta));
    expect(first.is_default).toBe(true);

    // Hold the branch's lock on another connection, then start a create that will clear A and set itself. While it waits, a reader must still see A:
    // the clear and the insert are one transaction, so the gap between them is invisible - and if the create did not take the lock at all, it would
    // already have committed and this would see the new default rather than A.
    const release = { done: false };
    const held = prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext('warehouse-default:${org.branchId}'))`);
      while (!release.done) await new Promise((r) => setTimeout(r, 25));
    }, { timeout: 20_000 });

    let resolved = false;
    const pending = asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: 'B', name: 'B', is_default: true }, actor, meta)).then((row) => {
      resolved = true;
      return row;
    });
    await new Promise((r) => setTimeout(r, 400));
    expect(resolved).toBe(false);
    const during = await prisma.warehouse.findMany({ where: { branch_id: org.branchId, is_default: true }, select: { code: true } });
    expect(during.map((w) => w.code)).toEqual(['A']);

    release.done = true;
    await held;
    await pending;
    const after = await prisma.warehouse.findMany({ where: { branch_id: org.branchId, is_default: true }, select: { code: true } });
    expect(after.map((w) => w.code)).toEqual(['B']);
  });

  it('a set-default waits for the branch\'s default lock instead of racing it', async () => {
    const org = await seedClinic('stores-lock@test.clinic');
    const actor = { id: '00000000-0000-4000-8000-0000000000aa', organization_id: org.organizationId };
    const meta = { ip_address: null, user_agent: null };
    const a = await asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: 'A', name: 'A' }, actor, meta));

    // The parallel case above ends with one default, which is the outcome the rule wants - but it also ends that way by luck of scheduling. This
    // case is the one that can only pass if the service actually takes the lock: hold the lock on another connection, call set-default, and check
    // that the call has not resolved while the lock is held. Without `pg_advisory_xact_lock` in the service it returns immediately.
    const release = { done: false };
    const held = prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext('warehouse-default:${org.branchId}'))`);
      while (!release.done) await new Promise((r) => setTimeout(r, 25));
    }, { timeout: 20_000 });

    let resolved = false;
    const pending = asClinic(org.organizationId, () => warehouse.setDefault(a.id, actor, meta)).then((row) => { resolved = true; return row; });
    await new Promise((r) => setTimeout(r, 400));
    expect(resolved).toBe(false);
    // And a reader in the middle of the swap sees the default that was there before it, never none: the clear and the set are one transaction,
    // so the intermediate "no default" state is not visible to anyone outside it.
    const midSwap = await prisma.warehouse.findMany({ where: { branch_id: org.branchId, is_default: true }, select: { code: true } });
    expect(midSwap.map((w) => w.code)).toEqual(['A']);

    release.done = true;
    await held;
    await pending;
    const defaults = await prisma.warehouse.findMany({ where: { branch_id: org.branchId, is_default: true }, select: { code: true } });
    expect(defaults.map((w) => w.code)).toEqual(['A']);
  });

  it('creates a location in a warehouse, and the first one is the default', async () => {
    const org = await seedClinic('stores-locations@test.clinic');
    const actor = { id: '00000000-0000-4000-8000-0000000000aa', organization_id: org.organizationId };
    const meta = { ip_address: null, user_agent: null };

    const store = await asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: 'MAIN', name: 'Main' }, actor, meta));
    const shelf = await asClinic(org.organizationId, () => warehouse.createLocation({ warehouse_id: store.id, code: 'SHELF-1', name: 'Shelf 1' }, actor, meta));
    expect({ code: shelf.code, is_default: shelf.is_default }).toEqual({ code: 'SHELF-1', is_default: true });

    const second = await asClinic(org.organizationId, () => warehouse.createLocation({ warehouse_id: store.id, code: 'SHELF-2', name: 'Shelf 2' }, actor, meta));
    await asClinic(org.organizationId, () => warehouse.setDefaultLocation(second.id, actor, meta));
    const defaults = await prisma.storageLocation.findMany({ where: { warehouse_id: store.id, is_default: true }, select: { code: true } });
    expect(defaults.map((l) => l.code)).toEqual(['SHELF-2']);
  });

  it('two concurrent location creates that both ask to be the default leave one default, not two', async () => {
    const org = await seedClinic('stores-locations-concurrent@test.clinic');
    const actor = { id: '00000000-0000-4000-8000-0000000000aa', organization_id: org.organizationId };
    const meta = { ip_address: null, user_agent: null };
    const store = await asClinic(org.organizationId, () => warehouse.create({ branch_id: org.branchId, code: 'A', name: 'A' }, actor, meta));

    // The same three statements as the warehouse create, over the locations of one warehouse: eight concurrent creates that each ask to be the
    // default leave exactly one.
    const created = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        asClinic(org.organizationId, () => warehouse.createLocation({ warehouse_id: store.id, code: `L${i}`, name: `L${i}`, is_default: true }, actor, meta))
      )
    );
    expect(created).toHaveLength(8);
    const defaults = await prisma.storageLocation.findMany({ where: { warehouse_id: store.id, is_default: true }, select: { code: true } });
    expect(defaults).toHaveLength(1);
  });

  it('a branch created after this table existed gets its own default store in the same transaction', async () => {
    const org = await seedClinic('stores-new-branch@test.clinic');
    const created = await asClinic(org.organizationId, () => createBranch({ name: 'Third', code: 'THIRD' }, org.organizationId));

    const store = await prisma.warehouse.findFirst({ where: { branch_id: created.id }, select: { code: true, is_default: true, locations: { select: { code: true, is_default: true } } } });
    expect(store).toEqual({ code: 'MAIN', is_default: true, locations: [{ code: 'DEFAULT', is_default: true }] });
  });

  it('a branch of another clinic looks like a 404, not a permission error', async () => {
    const mine = await seedClinic('stores-mine@test.clinic');
    const theirs = await seedClinic('stores-theirs@test.clinic');
    const actor = { id: '00000000-0000-4000-8000-0000000000aa', organization_id: mine.organizationId };

    await expect(asClinic(mine.organizationId, () => warehouse.create({ branch_id: theirs.branchId, code: 'X', name: 'X' }, actor, { ip_address: null, user_agent: null })))
      .rejects.toThrow(/branch_not_found/);
  });

  it('the HTTP surface lists warehouses and creates one, with the clinic\'s own permission keys', async () => {
    const org = await seedClinic('stores-http@test.clinic');
    const token = await loginAs(app, 'stores-http@test.clinic');

    const created = await request(app).post('/api/v1/warehouses').set(bearer(token))
      .send({ branch_id: org.branchId, code: 'FRONT', name: 'Front store' });
    expect(created.status).toBe(201);

    const listed = await request(app).get(`/api/v1/warehouses?branch_id=${org.branchId}`).set(bearer(token));
    expect(listed.status).toBe(200);
    expect(listed.body.data.items.map((w: { code: string }) => w.code)).toEqual(['FRONT']);
  });
});
