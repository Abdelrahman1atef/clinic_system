import { printIdentityOf, PRINT_IDENTITY_FIELDS } from '../../src/shared/branch-identity';

/**
 * #1196 slice 1: the identity a document prints. Every case is written against the property - a blank branch field prints the organisation's value,
 * never a blank - and against the two things this resolver must never do: print the branch's operational name as the clinic's name, or print the
 * organisation's Arabic line under the branch's other-language text.
 */
const branch = (over: Record<string, string | null> = {}) => ({
  address: null, address_ar: null, phone: null, license_number: null, tax_id: null,
  payment_instructions: null, payment_instructions_ar: null, ...over,
});
const organization = (over: Record<string, string | null> = {}) => ({
  address: 'Org street', address_ar: 'شارع المؤسسة', phone: '011', license_number: 'ORG-LIC',
  tax_id: 'ORG-TAX', payment_instructions: 'Pay at the desk', payment_instructions_ar: 'ادفع في الاستقبال', ...over,
});

describe('#1196 branch printed identity', () => {
  it('has exactly the five identity fields a branch may own', () => {
    expect([...PRINT_IDENTITY_FIELDS]).toEqual(['address', 'phone', 'license_number', 'tax_id', 'payment_instructions']);
  });

  it('never carries the clinic name: a branch name is an operational label, not a letterhead', () => {
    expect(Object.keys(printIdentityOf(branch(), organization()))).not.toContain('name');
    expect(Object.keys(printIdentityOf(branch(), organization()))).not.toContain('name_ar');
  });

  it.each(PRINT_IDENTITY_FIELDS)('%s: the branch value prints when the branch has one', (field) => {
    expect(printIdentityOf(branch({ [field]: 'branch value' }), organization())[field]).toBe('branch value');
  });

  it.each(PRINT_IDENTITY_FIELDS)('%s: a blank branch field prints the organisation value', (field) => {
    expect(printIdentityOf(branch({ [field]: '' }), organization())[field]).toBe(organization()[field]);
  });

  it.each(PRINT_IDENTITY_FIELDS)('%s: whitespace is blank, not a value', (field) => {
    expect(printIdentityOf(branch({ [field]: '   ' }), organization())[field]).toBe(organization()[field]);
  });

  it.each(PRINT_IDENTITY_FIELDS)('%s: blank on both sides prints nothing', (field) => {
    expect(printIdentityOf(branch(), organization({ [field]: '' }))[field]).toBeNull();
  });

  it.each(PRINT_IDENTITY_FIELDS)('%s: both set prints the branch, not the organisation', (field) => {
    expect(printIdentityOf(branch({ [field]: 'branch value' }), organization({ [field]: 'org value' }))[field]).toBe('branch value');
  });

  it('a branch address brings its own Arabic line, never the organisation one', () => {
    expect(printIdentityOf(branch(), organization()).address_ar).toBe('شارع المؤسسة');
    expect(printIdentityOf(branch({ address: 'North street' }), organization()).address_ar).toBeNull();
    expect(printIdentityOf(branch({ address: 'North street', address_ar: 'شارع الشمال' }), organization()).address_ar).toBe('شارع الشمال');
  });

  it('pairs the Arabic payment line with the language that won', () => {
    const own = printIdentityOf(branch({ payment_instructions: 'Pay at the branch', payment_instructions_ar: 'ادفع في الفرع' }), organization());
    expect(own.payment_instructions).toBe('Pay at the branch');
    expect(own.payment_instructions_ar).toBe('ادفع في الفرع');
    expect(printIdentityOf(branch({ payment_instructions: 'Pay at the branch' }), organization()).payment_instructions_ar).toBeNull();
  });

  it('prints the organisation identity when there is no branch at all', () => {
    const org = organization();
    expect(printIdentityOf(null, org)).toEqual({
      address: org.address, address_ar: org.address_ar, phone: org.phone, license_number: org.license_number,
      tax_id: org.tax_id, payment_instructions: org.payment_instructions, payment_instructions_ar: org.payment_instructions_ar,
    });
  });

  it('a branch with nothing filled prints exactly what the organisation prints today', () => {
    expect(printIdentityOf(branch(), organization())).toEqual(printIdentityOf(null, organization()));
  });
});
