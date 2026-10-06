/**
 * MVP v1.16 §7 rule 13 (021 research R34, FR-118–FR-121): a patient's coverage rules as pure functions — which fields
 * each file type carries, what makes a recorded coverage acceptable, and the card's expiry status. The status is
 * worked out on every read, never stored: a card whose expiry date is past is *expired*, one expiring within 30 days
 * (its expiry day included) is *expiring*. The client shows the status the server computes; it has no copy of these.
 */
import { addDays } from './time';

export const FILE_TYPES = ['cash', 'discount', 'insurance'] as const;
export type FileType = (typeof FILE_TYPES)[number];

export type CoverageStatus = 'valid' | 'expiring' | 'expired';

/** FR-121: a card expiring within this many days of the day in question is flagged. */
export const EXPIRING_WITHIN_DAYS = 30;

/** The data-model limits of the free-text fields. */
export const COVERAGE_TEXT_MAX = { insurance_class: 50, policy_number: 60, policy_name: 120, member_number: 60 } as const;
export type CoverageTextField = keyof typeof COVERAGE_TEXT_MAX;

export const PERCENT_FIELDS = ['discount_pct', 'copay_pct', 'medication_copay_pct'] as const;
export type PercentField = (typeof PERCENT_FIELDS)[number];

const TEXT_FIELDS = Object.keys(COVERAGE_TEXT_MAX) as CoverageTextField[];
const INSURANCE_FIELDS = ['insurance_company_id', ...TEXT_FIELDS, 'card_expiry', 'copay_pct', 'medication_copay_pct'] as const;
type CoverageField = 'discount_pct' | (typeof INSURANCE_FIELDS)[number];

/** The fields each file type carries; every other one is stored empty. */
export const FIELDS_OF: Readonly<Record<FileType, readonly CoverageField[]>> = {
  cash: [],
  discount: ['discount_pct'],
  insurance: INSURANCE_FIELDS,
};

/** A coverage as recorded (`PUT /patients/:id/coverage`): dates as `YYYY-MM-DD`, percentages as numbers. */
export interface CoverageInput {
  file_type: FileType;
  discount_pct?: number | null;
  insurance_company_id?: string | null;
  insurance_class?: string | null;
  policy_number?: string | null;
  policy_name?: string | null;
  member_number?: string | null;
  card_expiry?: string | null;
  copay_pct?: number | null;
  medication_copay_pct?: number | null;
}

export type NormalisedCoverage = { file_type: FileType } & { [K in CoverageField]: NonNullable<CoverageInput[K]> | null };

export interface CoverageFailure {
  field: string;
  /** A server message key (`coverage.*`). */
  key: string;
}

/** `cardExpiry` and `day` as `YYYY-MM-DD`; no card (cash, discount) is valid. */
export const coverageStatus = (cardExpiry: string | null | undefined, day: string): CoverageStatus => {
  if (!cardExpiry) return 'valid';
  if (cardExpiry < day) return 'expired';
  return cardExpiry <= addDays(day, EXPIRING_WITHIN_DAYS) ? 'expiring' : 'valid';
};

const blankToNull = (value: string | null | undefined) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' ? null : text;
};

/** What is stored for an input: the fields of its file type (text trimmed, blanks empty), every other one `null`. */
export const normaliseCoverage = (input: CoverageInput): NormalisedCoverage => {
  const kept = new Set<CoverageField>(FIELDS_OF[input.file_type]);
  const keep = <K extends CoverageField>(field: K) => (kept.has(field) ? input[field] ?? null : null);
  const text = (field: CoverageTextField) => (kept.has(field) ? blankToNull(input[field]) : null);
  return {
    file_type: input.file_type,
    discount_pct: keep('discount_pct'),
    insurance_company_id: kept.has('insurance_company_id') ? blankToNull(input.insurance_company_id) : null,
    insurance_class: text('insurance_class'),
    policy_number: text('policy_number'),
    policy_name: text('policy_name'),
    member_number: text('member_number'),
    card_expiry: kept.has('card_expiry') ? blankToNull(input.card_expiry) : null,
    copay_pct: keep('copay_pct'),
    medication_copay_pct: keep('medication_copay_pct'),
  };
};

const isPercentage = (value: number) => Number.isFinite(value) && value >= 0 && value <= 100;

/**
 * Rule 13's refusals for one coverage, field by field (empty = acceptable): discount needs its percentage, insurance
 * needs a company and the card expiry, percentages are 0–100. Only the fields of the file type are looked at; that
 * the company is an active one of the organisation is the service's to check.
 */
export const coverageFailures = (input: CoverageInput): CoverageFailure[] => {
  const coverage = normaliseCoverage(input);
  const failures: CoverageFailure[] = [];
  if (coverage.file_type === 'discount' && coverage.discount_pct === null) failures.push({ field: 'discount_pct', key: 'coverage.discount_required' });
  if (coverage.file_type === 'insurance') {
    if (!coverage.insurance_company_id) failures.push({ field: 'insurance_company_id', key: 'coverage.company_required' });
    if (!coverage.card_expiry) failures.push({ field: 'card_expiry', key: 'coverage.expiry_required' });
  }
  for (const field of PERCENT_FIELDS) {
    const value = coverage[field];
    if (value !== null && !isPercentage(value)) failures.push({ field, key: 'coverage.pct_range' });
  }
  return failures;
};
