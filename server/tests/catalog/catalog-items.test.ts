import bcrypt from 'bcryptjs';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { withRequestOrganization } from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { createStockItem } from '../../src/modules/accounting/costs.service';
import { addBarcode, addUnit, convertQuantity, createCatalogCategory, createCatalogItem, findItemByBarcode, listUnits } from '../../src/modules/catalog/catalog.service';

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

describe('the barcodes an item is scanned by (T099-02)', () => {
  it('adds a barcode to an item, and the scan resolves back to that item', async () => {
    const org = await seedClinic('barcode-add@test.clinic');
    const item = await inOrg(org.organizationId, (tx) => createCatalogItem(tx, { organizationId: org.organizationId, sku: 'BC-1', name: 'Gauze', baseUnit: 'roll' }));
    const barcode = await inOrg(org.organizationId, (tx) => addBarcode(tx, { organizationId: org.organizationId, catalogItemId: item.id, barcode: '6281000123456' }));

    expect(barcode).toMatchObject({ catalog_item_id: item.id, barcode: '6281000123456' });
    const scanned = await inOrg(org.organizationId, (tx) => findItemByBarcode(tx, org.organizationId, '6281000123456'));
    expect(scanned).toMatchObject({ id: item.id, sku: 'BC-1' });
  });

  it('treats a repeated add of the same barcode on the same item as the same fact, not a second row', async () => {
    const org = await seedClinic('barcode-repeat@test.clinic');
    const item = await inOrg(org.organizationId, (tx) => createCatalogItem(tx, { organizationId: org.organizationId, sku: 'BC-2', name: 'Tape', baseUnit: 'roll' }));
    const first = await inOrg(org.organizationId, (tx) => addBarcode(tx, { organizationId: org.organizationId, catalogItemId: item.id, barcode: '111' }));
    const again = await inOrg(org.organizationId, (tx) => addBarcode(tx, { organizationId: org.organizationId, catalogItemId: item.id, barcode: '111' }));

    expect(again.id).toBe(first.id);
    expect(await prisma.catalogItemBarcode.count({ where: { organization_id: org.organizationId, barcode: '111' } })).toBe(1);
  });

  it('refuses a barcode another item already has, by its message key', async () => {
    const org = await seedClinic('barcode-clash@test.clinic');
    const first = await inOrg(org.organizationId, (tx) => createCatalogItem(tx, { organizationId: org.organizationId, sku: 'BC-3', name: 'Swab', baseUnit: 'box' }));
    const second = await inOrg(org.organizationId, (tx) => createCatalogItem(tx, { organizationId: org.organizationId, sku: 'BC-4', name: 'Glove', baseUnit: 'box' }));
    await inOrg(org.organizationId, (tx) => addBarcode(tx, { organizationId: org.organizationId, catalogItemId: first.id, barcode: '222' }));

    await expect(inOrg(org.organizationId, (tx) => addBarcode(tx, { organizationId: org.organizationId, catalogItemId: second.id, barcode: '222' })))
      .rejects.toMatchObject({ status: 409, messageKey: 'inventory_catalog.barcode_taken' });
    expect(await prisma.catalogItemBarcode.count({ where: { organization_id: org.organizationId, barcode: '222' } })).toBe(1);
  });

  it('refuses a barcode on an item the clinic does not have', async () => {
    const org = await seedClinic('barcode-missing@test.clinic');
    await expect(inOrg(org.organizationId, (tx) => addBarcode(tx, { organizationId: org.organizationId, catalogItemId: '00000000-0000-4000-8000-000000000000', barcode: '333' })))
      .rejects.toMatchObject({ status: 404, messageKey: 'inventory_catalog.item_not_found' });
  });

  it('lets two clinics hold the same barcode, and neither scan sees the other', async () => {
    const first = await seedClinic('barcode-first@test.clinic');
    const second = await seedClinic('barcode-second@test.clinic');
    const firstItem = await inOrg(first.organizationId, (tx) => createCatalogItem(tx, { organizationId: first.organizationId, sku: 'SAME-1', name: 'Mask', baseUnit: 'box' }));
    const secondItem = await inOrg(second.organizationId, (tx) => createCatalogItem(tx, { organizationId: second.organizationId, sku: 'SAME-1', name: 'Mask', baseUnit: 'box' }));
    await inOrg(first.organizationId, (tx) => addBarcode(tx, { organizationId: first.organizationId, catalogItemId: firstItem.id, barcode: '999' }));
    await inOrg(second.organizationId, (tx) => addBarcode(tx, { organizationId: second.organizationId, catalogItemId: secondItem.id, barcode: '999' }));

    // No organization_id predicate: row-level security is the only thing narrowing this read, so a missing policy fails here.
    const firstSees = await inOrg(first.organizationId, (tx) => tx.catalogItemBarcode.findMany({ select: { catalog_item_id: true } }));
    const secondSees = await inOrg(second.organizationId, (tx) => tx.catalogItemBarcode.findMany({ select: { catalog_item_id: true } }));
    expect(firstSees).toEqual([{ catalog_item_id: firstItem.id }]);
    expect(secondSees).toEqual([{ catalog_item_id: secondItem.id }]);
  });

  it('refuses a blank barcode that never passes through the route, at the database, and takes a real one by the same path (#747)', async () => {
    const org = await seedClinic('barcode-blank@test.clinic');
    const item = await inOrg(org.organizationId, (tx) => createCatalogItem(tx, { organizationId: org.organizationId, sku: 'BLANK', name: 'Swabs', baseUnit: 'box' }));
    const write = (barcode: string) => inOrg(org.organizationId, (tx) => tx.catalogItemBarcode.create({ data: { organization_id: org.organizationId, catalog_item_id: item.id, barcode } }));

    await expect(write('')).rejects.toThrow(/catalog_item_barcodes_barcode_not_blank_check/);
    await expect(write('   ')).rejects.toThrow(/catalog_item_barcodes_barcode_not_blank_check/);
    await expect(write('747')).resolves.toMatchObject({ barcode: '747' });
  });
});

describe('the units an item is bought and consumed in (T099-03)', () => {
  it('converts a purchase unit into the base unit exactly, and refuses the quantity that would need a fraction of a thousandth', async () => {
    const org = await seedClinic('unit-convert@test.clinic');
    const item = await inOrg(org.organizationId, (tx) => createCatalogItem(tx, { organizationId: org.organizationId, sku: 'UN-1', name: 'Paracetamol', baseUnit: 'tablet' }));
    await inOrg(org.organizationId, (tx) => addUnit(tx, { organizationId: org.organizationId, catalogItemId: item.id, name: 'strip', isPurchase: true, isConsumption: true, numerator: 10n, denominator: 1n }));

    const inTablets = await inOrg(org.organizationId, (tx) => convertQuantity(tx, { organizationId: org.organizationId, catalogItemId: item.id, from: 'strip', to: 'tablet', quantityMilli: 2000n }));
    expect(inTablets).toEqual({ quantity_milli: '20000', unit: 'tablet' });
    // The boundary on the other side of the same conversion: 1.000 tablets is 0.100 strips, and it is the smallest one that comes out whole.
    const inStrips = await inOrg(org.organizationId, (tx) => convertQuantity(tx, { organizationId: org.organizationId, catalogItemId: item.id, from: 'tablet', to: 'strip', quantityMilli: 1000n }));
    expect(inStrips).toEqual({ quantity_milli: '100', unit: 'strip' });

    // 0.001 of a tablet is a tenth of a thousandth of a strip. Rounded, it would answer 0 and the count would drift; refused, it says so.
    // The refusal carries the two units in `params`, so the sentence the person reads names them instead of saying "this unit".
    await expect(inOrg(org.organizationId, (tx) => convertQuantity(tx, { organizationId: org.organizationId, catalogItemId: item.id, from: 'tablet', to: 'strip', quantityMilli: 1n })))
      .rejects.toMatchObject({ status: 422, messageKey: 'inventory_catalog.conversion_lossy', params: { from: 'tablet', to: 'strip' } });
  });

  it('refuses a unit the item does not have, and a second unit named after the base', async () => {
    const org = await seedClinic('unit-refuse@test.clinic');
    const item = await inOrg(org.organizationId, (tx) => createCatalogItem(tx, { organizationId: org.organizationId, sku: 'UN-2', name: 'Gauze', baseUnit: 'roll' }));

    await expect(inOrg(org.organizationId, (tx) => addUnit(tx, { organizationId: org.organizationId, catalogItemId: item.id, name: 'roll', isPurchase: true, isConsumption: false, numerator: 1n, denominator: 1n })))
      .rejects.toMatchObject({ status: 409, messageKey: 'inventory_catalog.unit_is_base' });
    await expect(inOrg(org.organizationId, (tx) => convertQuantity(tx, { organizationId: org.organizationId, catalogItemId: item.id, from: 'roll', to: 'box', quantityMilli: 1000n })))
      .rejects.toMatchObject({ status: 404, messageKey: 'inventory_catalog.unit_not_found' });

    await inOrg(org.organizationId, (tx) => addUnit(tx, { organizationId: org.organizationId, catalogItemId: item.id, name: 'box', isPurchase: true, isConsumption: false, numerator: 12n, denominator: 1n }));
    await expect(inOrg(org.organizationId, (tx) => addUnit(tx, { organizationId: org.organizationId, catalogItemId: item.id, name: 'box', isPurchase: false, isConsumption: true, numerator: 24n, denominator: 1n })))
      .rejects.toMatchObject({ status: 409, messageKey: 'inventory_catalog.unit_taken' });
  });

  it('refuses a ratio or a role the table cannot mean, at the database', async () => {
    const org = await seedClinic('unit-check@test.clinic');
    const item = await inOrg(org.organizationId, (tx) => createCatalogItem(tx, { organizationId: org.organizationId, sku: 'UN-3', name: 'Tape', baseUnit: 'roll' }));

    // Neither bought nor consumed: a row nothing reads. Zero on either side of the ratio: a division the conversion would have to refuse later.
    await expect(inOrg(org.organizationId, (tx) => tx.catalogItemUnit.create({ data: { organization_id: org.organizationId, catalog_item_id: item.id, name: 'orphan', numerator: 1n, denominator: 1n } })))
      .rejects.toThrow(/catalog_item_units_role_check/);
    await expect(inOrg(org.organizationId, (tx) => tx.catalogItemUnit.create({ data: { organization_id: org.organizationId, catalog_item_id: item.id, name: 'zero', is_purchase: true, numerator: 0n, denominator: 1n } })))
      .rejects.toThrow(/catalog_item_units_numerator_check/);
  });

  it('keeps each clinic\'s units to itself, read with no organization_id predicate', async () => {
    const first = await seedClinic('unit-first@test.clinic');
    const second = await seedClinic('unit-second@test.clinic');
    const firstItem = await inOrg(first.organizationId, (tx) => createCatalogItem(tx, { organizationId: first.organizationId, sku: 'SAME-U', name: 'Mask', baseUnit: 'piece' }));
    const secondItem = await inOrg(second.organizationId, (tx) => createCatalogItem(tx, { organizationId: second.organizationId, sku: 'SAME-U', name: 'Mask', baseUnit: 'piece' }));
    await inOrg(first.organizationId, (tx) => addUnit(tx, { organizationId: first.organizationId, catalogItemId: firstItem.id, name: 'box', isPurchase: true, isConsumption: true, numerator: 50n, denominator: 1n }));
    await inOrg(second.organizationId, (tx) => addUnit(tx, { organizationId: second.organizationId, catalogItemId: secondItem.id, name: 'box', isPurchase: true, isConsumption: true, numerator: 100n, denominator: 1n }));

    // No organization_id predicate: row-level security is the only thing narrowing these reads, so a missing policy fails here.
    const firstSees = await inOrg(first.organizationId, (tx) => tx.catalogItemUnit.findMany({ select: { catalog_item_id: true, numerator: true } }));
    const secondSees = await inOrg(second.organizationId, (tx) => tx.catalogItemUnit.findMany({ select: { catalog_item_id: true, numerator: true } }));
    expect(firstSees).toEqual([{ catalog_item_id: firstItem.id, numerator: 50n }]);
    expect(secondSees).toEqual([{ catalog_item_id: secondItem.id, numerator: 100n }]);

    // And the other clinic's item is not there to convert against: the item itself is invisible, not merely its unit.
    await expect(inOrg(second.organizationId, (tx) => convertQuantity(tx, { organizationId: second.organizationId, catalogItemId: firstItem.id, from: 'box', to: 'piece', quantityMilli: 1000n })))
      .rejects.toMatchObject({ status: 404, messageKey: 'inventory_catalog.item_not_found' });
  });

  it('lists an item\'s units with the ratio written as a string, because a ratio is not a JSON number', async () => {
    const org = await seedClinic('unit-list@test.clinic');
    const item = await inOrg(org.organizationId, (tx) => createCatalogItem(tx, { organizationId: org.organizationId, sku: 'UN-4', name: 'Syrup', baseUnit: 'ml' }));
    await inOrg(org.organizationId, (tx) => addUnit(tx, { organizationId: org.organizationId, catalogItemId: item.id, name: 'bottle', nameAr: 'زجاجة', isPurchase: true, isConsumption: false, numerator: 500n, denominator: 1n }));

    const units = await inOrg(org.organizationId, (tx) => listUnits(tx, org.organizationId, item.id));
    expect(units).toMatchObject([{ name: 'bottle', name_ar: 'زجاجة', is_purchase: true, is_consumption: false, numerator: '500', denominator: '1' }]);
    expect(JSON.parse(JSON.stringify(units))[0].numerator).toBe('500');
  });
});

describe('a unit name is a key, stored in one form (T099-03a)', () => {
  it('stores a mixed-case base unit and unit name trimmed and lower-cased, and converts between them', async () => {
    const org = await seedClinic('norm-store@test.clinic');
    const item = await inOrg(org.organizationId, (tx) => createCatalogItem(tx, { organizationId: org.organizationId, sku: 'NM-1', name: 'Gauze', baseUnit: '  Tablet ' }));
    expect(item.base_unit).toBe('tablet');

    const unit = await inOrg(org.organizationId, (tx) => addUnit(tx, { organizationId: org.organizationId, catalogItemId: item.id, name: 'STRIP', nameAr: 'شريط', isPurchase: true, numerator: 10n, denominator: 1n }));
    expect(unit.name).toBe('strip');
    // The label beside the key keeps the clinic's own words.
    expect(unit.name_ar).toBe('شريط');

    // A scan that names the unit the way a person typed it still resolves: the fold happens once, at the boundary.
    const converted = await inOrg(org.organizationId, (tx) => convertQuantity(tx, { organizationId: org.organizationId, catalogItemId: item.id, from: 'Strip', to: 'TABLET', quantityMilli: 2000n }));
    // The answer names the unit in its stored form, so two callers asking with different spellings get the same record back.
    expect(converted).toEqual({ quantity_milli: '20000', unit: 'tablet' });
  });

  it('refuses a second unit whose name differs only in case, and a unit that is the base spelled differently', async () => {
    const org = await seedClinic('norm-refuse@test.clinic');
    const item = await inOrg(org.organizationId, (tx) => createCatalogItem(tx, { organizationId: org.organizationId, sku: 'NM-2', name: 'Tape', baseUnit: 'roll' }));
    await inOrg(org.organizationId, (tx) => addUnit(tx, { organizationId: org.organizationId, catalogItemId: item.id, name: 'Box', isPurchase: true, numerator: 12n, denominator: 1n }));

    await expect(inOrg(org.organizationId, (tx) => addUnit(tx, { organizationId: org.organizationId, catalogItemId: item.id, name: 'box', isPurchase: false, isConsumption: true, numerator: 24n, denominator: 1n })))
      .rejects.toMatchObject({ status: 409, messageKey: 'inventory_catalog.unit_taken' });
    await expect(inOrg(org.organizationId, (tx) => addUnit(tx, { organizationId: org.organizationId, catalogItemId: item.id, name: 'Roll', isPurchase: true, numerator: 1n, denominator: 1n })))
      .rejects.toMatchObject({ status: 409, messageKey: 'inventory_catalog.unit_is_base' });
    expect(await prisma.catalogItemUnit.count({ where: { organization_id: org.organizationId } })).toBe(1);
  });

  it('refuses a mixed-case write that never passes through the service, at the database', async () => {
    const org = await seedClinic('norm-check@test.clinic');
    const item = await inOrg(org.organizationId, (tx) => createCatalogItem(tx, { organizationId: org.organizationId, sku: 'NM-3', name: 'Syrup', baseUnit: 'ml' }));

    await expect(inOrg(org.organizationId, (tx) => tx.catalogItemUnit.create({ data: { organization_id: org.organizationId, catalog_item_id: item.id, name: 'Bottle', is_purchase: true, numerator: 500n, denominator: 1n } })))
      .rejects.toThrow(/catalog_item_units_name_normalised_check/);
    await expect(inOrg(org.organizationId, (tx) => tx.catalogItem.update({ where: { id: item.id }, data: { base_unit: ' ML ' } })))
      .rejects.toThrow(/catalog_items_base_unit_normalised_check/);
  });
});
