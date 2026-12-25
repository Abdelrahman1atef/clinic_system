import bcrypt from 'bcryptjs';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { withRequestOrganization } from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { createStockItem } from '../../src/modules/accounting/costs.service';
import { createCatalogCategory, createCatalogItem } from '../../src/modules/catalog/catalog.service';

/**
 * 079 WP-16 T099-01 (G57 FR-058): the universal item identity.
 *
 * What is proven: an item created through the stock path is named in the clinic's catalogue, with the book item and the catalogue row carrying the same id;
 * a SKU already in the clinic's catalogue is refused rather than duplicated; and a second clinic can use the same SKU while seeing none of the first clinic's
 * catalogue - the invisibility is read through the tenant connection, not asserted.
 */
const seedClinic = async (email: string): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `Catalog ${email}`, email, phone: '+966500000007' } });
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

const item = (org: SeededContext, sku: string) => ({ organizationId: org.organizationId, actorId: org.userId, sku, name: `Item ${sku}`, unit: 'box' });

beforeEach(async () => { await resetDb(); });
afterAll(async () => { await disconnectDb(); });

describe('the catalogue (T099-01)', () => {
  it('names an item created through the stock path, and the book item carries the same id', async () => {
    const org = await seedClinic('catalog-create@test.clinic');
    const created = await inOrg(org.organizationId, (tx) => createStockItem(tx, item(org, 'SKU-1')));

    const catalogue = await prisma.catalogItem.findUnique({ where: { id: created.id } });
    expect(catalogue).toMatchObject({ id: created.id, organization_id: org.organizationId, sku: 'SKU-1', name: 'Item SKU-1', base_unit: 'box', active: true });
    expect(created.catalog_item_id).toBe(created.id);
  });

  it('refuses a SKU the clinic already has, by its message key', async () => {
    const org = await seedClinic('catalog-duplicate@test.clinic');
    await inOrg(org.organizationId, (tx) => createStockItem(tx, item(org, 'SKU-2')));

    await expect(inOrg(org.organizationId, (tx) => createStockItem(tx, item(org, 'SKU-2'))))
      .rejects.toMatchObject({ status: 409, messageKey: 'inventory_catalog.sku_taken' });
    expect(await prisma.catalogItem.count({ where: { organization_id: org.organizationId, sku: 'SKU-2' } })).toBe(1);
  });

  it('gives two clinics the same SKU as two items, and neither sees the other', async () => {
    const first = await seedClinic('catalog-first@test.clinic');
    const second = await seedClinic('catalog-second@test.clinic');
    const firstItem = await inOrg(first.organizationId, (tx) => createStockItem(tx, item(first, 'GLOVE-M')));
    const secondItem = await inOrg(second.organizationId, (tx) => createStockItem(tx, item(second, 'GLOVE-M')));
    expect(firstItem.id).not.toBe(secondItem.id);

    // Read through each clinic's own tenant connection with NO organization_id predicate: the only thing that can narrow these reads is row-level security, so
    // deleting the policies from the migration fails here. `listCatalogItems` filters on organization_id, and a filter would make this pass whatever the
    // database did.
    const firstSees = await inOrg(first.organizationId, (tx) => tx.catalogItem.findMany({ select: { id: true }, orderBy: { id: 'asc' } }));
    const secondSees = await inOrg(second.organizationId, (tx) => tx.catalogItem.findMany({ select: { id: true }, orderBy: { id: 'asc' } }));
    expect(firstSees.map((row) => row.id)).toEqual([firstItem.id]);
    expect(secondSees.map((row) => row.id)).toEqual([secondItem.id]);
  });

  it('keeps bilingual categories per clinic, and an item can name one', async () => {
    const org = await seedClinic('catalog-category@test.clinic');
    const { category, created } = await inOrg(org.organizationId, async (tx) => {
      const category = await createCatalogCategory(tx, { organizationId: org.organizationId, name: 'Consumables', nameAr: 'مستهلكات', sortOrder: 2 });
      const created = await createCatalogItem(tx, { organizationId: org.organizationId, sku: 'CAT-1', name: 'Gauze', nameAr: 'شاش', baseUnit: 'roll', categoryId: category.id });
      return { category, created };
    });
    expect(category).toMatchObject({ name: 'Consumables', name_ar: 'مستهلكات', sort_order: 2 });
    expect(created).toMatchObject({ category_id: category.id, name_ar: 'شاش' });
  });
});
