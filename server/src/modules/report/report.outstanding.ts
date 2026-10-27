
import { personRef } from '../../shared/person';
import { AGE_BUCKETS, ageBucket, type AgeBucket } from '../../shared/report-periods';
import * as repo from './report.repository';
import { fromUnits, toUnits } from '../../shared/currency-context';

/**
 * 025 US3 (MVP v1.20 §15 *Reporting Amendment* rule 11, definitions *Patient outstanding*, *Credit due*, *Age bucket*,
 * *Insurers owe*; §21 Reporting #8, #9): who owes the clinic money as it stands on the organisation's today — the
 * patients owing at least the minimum (largest first, paged), each debt aged by its invoice's due date, the totals of
 * the whole filtered list, the patients left out by the minimum, the credits due to patients (never netted) and what
 * the insurance companies owe. Amounts are summed in cents and answered as 2-decimal strings.
 */

export interface OutstandingInput {
  organization_id: string;
  branch_id: string | null;
  /** The organisation's today (`YYYY-MM-DD`) — the day the debts are aged against. */
  today: string;
  /** The minimum outstanding of a listed patient, in cents. */
  min_cents: number;
  skip: number;
  take: number;
}

type BucketCents = Record<AgeBucket, number>;

const cents = (value: string | null | undefined) => toUnits(value ?? '0');
const emptyBuckets = (): BucketCents => ({ not_due: 0, d1_30: 0, d31_60: 0, d61_90: 0, over_90: 0 });
const bucketStrings = (b: BucketCents) => Object.fromEntries(AGE_BUCKETS.map((key) => [key, fromUnits(b[key])])) as Record<AgeBucket, string>;

/** Adds a balance due on `due_date` to its age bucket (an invoice without a due date cannot be past due — decision I20). */
const addTo = (buckets: BucketCents, row: repo.OwedDueRow, today: string) => {
  const bucket: AgeBucket = row.due_date ? ageBucket(row.due_date, today) : 'not_due';
  buckets[bucket] += cents(row.amount);
};

/** `GET /reports/outstanding` — rule 11 (without `generated_at`, `scope`, `currency`, which the service adds). */
export const outstandingAnswer = async (input: OutstandingInput) => {
  const scope: repo.BranchScope = { organization_id: input.organization_id, branch_id: input.branch_id };
  const min = fromUnits(input.min_cents);
  const [page, listedByDue, summary, credit, insurersOwe] = await Promise.all([
    repo.owedPatients(scope, min, { skip: input.skip, take: input.take }),
    repo.owedListedByDueDate(scope, min),
    repo.owedSummary(scope, min),
    repo.creditDueOf(scope),
    repo.insurersOweOf(scope),
  ]);
  const pageByDue = page.length ? await repo.owedByDueDate(scope, page.map((row) => row.patient_id)) : [];

  const perPatient = new Map<string, BucketCents>();
  for (const row of pageByDue) {
    const buckets = perPatient.get(row.patient_id ?? '') ?? emptyBuckets();
    addTo(buckets, row, input.today);
    perPatient.set(row.patient_id ?? '', buckets);
  }
  const totalBuckets = emptyBuckets();
  for (const row of listedByDue) addTo(totalBuckets, row, input.today);

  return {
    filters: { branch_id: input.branch_id, min_balance: min },
    items: page.map((row) => {
      const { name, name_ar } = personRef({ id: row.patient_id, first_name: row.first_name, last_name: row.last_name, first_name_ar: row.first_name_ar, last_name_ar: row.last_name_ar });
      return {
        patient: { id: row.patient_id, patient_number: row.patient_number, name, name_ar, phone: row.phone },
        invoices: row.invoices,
        outstanding: fromUnits(cents(row.outstanding)),
        buckets: bucketStrings(perPatient.get(row.patient_id) ?? emptyBuckets()),
        oldest_due_date: row.oldest_due_date,
        last_payment_date: row.last_payment_date,
        credit_due: fromUnits(cents(row.credit_due)),
      };
    }),
    total: summary.patients,
    skip: input.skip,
    take: input.take,
    totals: { patients: summary.patients, outstanding: fromUnits(cents(summary.outstanding)), buckets: bucketStrings(totalBuckets) },
    below_minimum: { patients: summary.below_patients, amount: fromUnits(cents(summary.below_amount)) },
    credit_due: { patients: credit.patients, amount: fromUnits(cents(credit.amount)) },
    insurers_owe: fromUnits(cents(insurersOwe)),
  };
};
