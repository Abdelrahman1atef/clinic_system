import { printIdentityOf, PRINT_IDENTITY_FIELDS } from '../../src/modules/branch/branch-identity';

/**
 * #1196 slice 1: the identity a document prints. The property under test is the fallback - a blank branch field prints the organisation's value,
 * never a blank - so every case is written against that, not against the shape of the function.
 */
const branch = (over: Record<string, string | null> = {}) => ({
  name: 'North Branch', name_ar: null, address: null, phone: null, license_number: null, tax_id: null,
  payment_instructions: null, payment_instructions_ar: null, ...over,
});
const organization = (over: Record<string, string | null> = {}) => ({
  name: 'Clinic', name_ar: 'العيادة', address: 'Org street', address_ar: 'شارع المؤسسة', phone: '011', license_number: 'ORG-LIC',
  tax_id: 'ORG-TAX', payment_instructions: 'Pay at the desk', payment_instructions_ar: 'ادفع في الاستقبال', ...over,
});

describe('#1196 branch printed identity', () => {
  it('has exactly the six identity fields a document shows', () => {
    expect([...PRINT_IDENTITY_FIELDS]).toEqual(['name', 'address', 'phone', 'license_number', 'tax_id', 'payment_instructions']);
  });

  it.each(PRINT_IDENTITY_FIELDS)('%s: the branch value prints when the branch has one', (field) => {
    const resolved = printIdentityOf(branch({ [field]: 'branch value' }), organization());
    expect(resolved[field]).toBe('branch value');
  });

  it.each(PRINT_IDENTITY_FIELDS)('%s: a blank branch field prints the organisation value', (field) => {
    const resolved = printIdentityOf(branch({ [field]: '' }), organization());
    expect(resolved[field]).toBe(organization()[field]);
  });

  it.each(PRINT_IDENTITY_FIELDS)('%s: whitespace is blank, not a value', (field) => {
    const resolved = printIdentityOf(branch({ [field]: '   ' }), organization());
    expect(resolved[field]).toBe(organization()[field]);
  });

  it.each(PRINT_IDENTITY_FIELDS)('%s: blank on both sides prints nothing', (field) => {
    const resolved = printIdentityOf(branch(), organization({ [field]: '' }));
    expect(resolved[field]).toBeNull();
  });

  it.each(PRINT_IDENTITY_FIELDS)('%s: both set prints the branch, not the organisation', (field) => {
    const resolved = printIdentityOf(branch({ [field]: 'branch value' }), organization({ [field]: 'org value' }));
    expect(resolved[field]).toBe('branch value');
  });

  it('prints the organisation Arabic line only when the organisation value is the one that prints', () => {
    expect(printIdentityOf(branch(), organization()).address_ar).toBe('شارع المؤسسة');
    // The branch address wins, so the organisation's Arabic street is not printed under the branch's own text.
    expect(printIdentityOf(branch({ address: 'North street' }), organization()).address_ar).toBeNull();
  });

  it('pairs the Arabic fields with the language that won: a branch payment line brings its own Arabic', () => {
    const resolved = printIdentityOf(branch({ payment_instructions: 'Pay at the branch', payment_instructions_ar: 'ادفع في الفرع' }), organization());
    expect(resolved.payment_instructions).toBe('Pay at the branch');
    expect(resolved.payment_instructions_ar).toBe('ادفع في الفرع');
    const noArabic = printIdentityOf(branch({ payment_instructions: 'Pay at the branch' }), organization());
    expect(noArabic.payment_instructions_ar).toBeNull();
  });

  it('a branch with nothing filled prints exactly what the organisation prints today', () => {
    const org = organization();
    const resolved = printIdentityOf(branch(), org);
    expect(resolved).toEqual({
      name: org.name, name_ar: org.name_ar, address: org.address, address_ar: org.address_ar, phone: org.phone,
      license_number: org.license_number, tax_id: org.tax_id, payment_instructions: org.payment_instructions,
      payment_instructions_ar: org.payment_instructions_ar,
    });
  });
});
