import type { Branch, Organization } from '@prisma/client';

/**
 * The identity a printed document shows, resolved branch-first (#1196). `name` and the logo are **not** here on purpose: the clinic's name belongs to
 * the organisation, and a branch's name is its operational label - the branch pickers, the staff assignment, the reports filter and the waiting display
 * all read it - so renaming a branch must never change what an invoice says it is.
 */
export const PRINT_IDENTITY_FIELDS = ['address', 'phone', 'license_number', 'tax_id', 'payment_instructions'] as const;
export type PrintIdentityField = (typeof PRINT_IDENTITY_FIELDS)[number];

/** What a document prints: the branch's own value when it has one, the organisation's when it does not, nothing when neither has one. */
export type PrintIdentity = Record<PrintIdentityField, string | null> & {
  address_ar: string | null;
  payment_instructions_ar: string | null;
};

type BranchIdentity = Pick<Branch, 'address' | 'address_ar' | 'phone' | 'license_number' | 'tax_id' | 'payment_instructions' | 'payment_instructions_ar'>;
type OrganizationIdentity = Pick<
  Organization,
  'address' | 'address_ar' | 'phone' | 'license_number' | 'tax_id' | 'payment_instructions' | 'payment_instructions_ar'
>;

/** A value nobody typed is not a value: whitespace counts as blank, and blank is what makes the fallback work. */
const filled = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? '').trim();
  return trimmed === '' ? null : trimmed;
};

/**
 * The identity a document prints, field by field (#1196): the branch's value when it has one, the organisation's when it does not, and nothing when
 * neither has one - a blank stays blank rather than becoming a placeholder.
 *
 * `branch` is nullable because slice 2 has documents with no branch behind them (a patient statement, a report spanning every branch): those print the
 * organisation's identity, which is exactly what this returns for null.
 *
 * The two fields with an Arabic counterpart resolve as a pair: when the branch's own value wins, the branch's own Arabic line is what prints - the
 * organisation's Arabic text is never printed under the branch's other-language line.
 */
export const printIdentityOf = (branch: BranchIdentity | null, organization: OrganizationIdentity): PrintIdentity => {
  const pair = (
    branchPrimary: string | null | undefined,
    branchSecondary: string | null | undefined,
    organizationPrimary: string | null,
    organizationSecondary: string | null
  ): [string | null, string | null] => {
    const own = filled(branchPrimary);
    return own === null ? [filled(organizationPrimary), filled(organizationSecondary)] : [own, filled(branchSecondary)];
  };

  const [address, addressAr] = pair(branch?.address, branch?.address_ar, organization.address, organization.address_ar);
  const [instructions, instructionsAr] = pair(
    branch?.payment_instructions,
    branch?.payment_instructions_ar,
    organization.payment_instructions,
    organization.payment_instructions_ar
  );

  return {
    address,
    address_ar: addressAr,
    phone: filled(branch?.phone) ?? filled(organization.phone),
    license_number: filled(branch?.license_number) ?? filled(organization.license_number),
    tax_id: filled(branch?.tax_id) ?? filled(organization.tax_id),
    payment_instructions: instructions,
    payment_instructions_ar: instructionsAr,
  };
};
