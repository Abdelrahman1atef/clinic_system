import type { Branch, Organization } from '@prisma/client';

/** The six identity fields a printed document shows, each resolved branch-first (#1196). */
export const PRINT_IDENTITY_FIELDS = ['name', 'address', 'phone', 'license_number', 'tax_id', 'payment_instructions'] as const;
export type PrintIdentityField = (typeof PRINT_IDENTITY_FIELDS)[number];

/** What a document prints: the branch's own value when it has one, the organisation's when it does not, nothing when neither has one. */
export type PrintIdentity = Record<PrintIdentityField, string | null> & {
  name_ar: string | null;
  address_ar: string | null;
  payment_instructions_ar: string | null;
};

type BranchIdentity = Pick<
  Branch,
  'name' | 'name_ar' | 'address' | 'phone' | 'license_number' | 'tax_id' | 'payment_instructions' | 'payment_instructions_ar'
>;
type OrganizationIdentity = Pick<
  Organization,
  'name' | 'name_ar' | 'address' | 'address_ar' | 'phone' | 'license_number' | 'tax_id' | 'payment_instructions' | 'payment_instructions_ar'
>;

/** A value nobody typed is not a value: whitespace counts as blank, and blank is what makes the fallback work. */
const filled = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? '').trim();
  return trimmed === '' ? null : trimmed;
};

/**
 * The identity a document prints, resolved field by field (#1196): the branch's value when it has one, the organisation's when it does not, and
 * nothing when neither has one - a blank stays blank rather than becoming a placeholder.
 *
 * The three fields that have an Arabic counterpart resolve as a pair: when the branch's own primary value wins, its own Arabic value is what
 * prints (nothing when the branch has none) - the organisation's Arabic line is never printed under the branch's other-language text. A branch
 * has no Arabic address column, so a branch address prints with no Arabic line until one is added.
 */
export const printIdentityOf = (branch: BranchIdentity, organization: OrganizationIdentity): PrintIdentity => {
  const pair = (
    branchPrimary: string | null,
    branchSecondary: string | null,
    organizationPrimary: string | null,
    organizationSecondary: string | null
  ): [string | null, string | null] => {
    const own = filled(branchPrimary);
    return own === null
      ? [filled(organizationPrimary), filled(organizationSecondary)]
      : [own, filled(branchSecondary)];
  };

  const [name, nameAr] = pair(branch.name, branch.name_ar, organization.name, organization.name_ar);
  const [address, addressAr] = pair(branch.address, null, organization.address, organization.address_ar);
  const [instructions, instructionsAr] = pair(
    branch.payment_instructions,
    branch.payment_instructions_ar,
    organization.payment_instructions,
    organization.payment_instructions_ar
  );

  return {
    name,
    name_ar: nameAr,
    address,
    address_ar: addressAr,
    phone: filled(branch.phone) ?? filled(organization.phone),
    license_number: filled(branch.license_number) ?? filled(organization.license_number),
    tax_id: filled(branch.tax_id) ?? filled(organization.tax_id),
    payment_instructions: instructions,
    payment_instructions_ar: instructionsAr,
  };
};
