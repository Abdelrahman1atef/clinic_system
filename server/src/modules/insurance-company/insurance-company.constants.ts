/** MVP v1.16 §7 `InsuranceCompany`: the English name is required, both names are at most 150 characters. */
export const COMPANY_NAME_MAX = 150;

/** What a create or an edit may set; nothing else reaches the repository. A company is never deleted (FR-120). */
export const COMPANY_FIELDS = ['name', 'name_ar', 'is_active'] as const;

/** The columns every response carries. */
export const COMPANY_SELECT = { id: true, name: true, name_ar: true, is_active: true, created_at: true, updated_at: true } as const;
