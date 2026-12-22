import { bucketOf, buckets, rate, type Range } from '../../shared/report-periods';
import * as repo from './report.repository';
import { ACQUISITION_SOURCES } from './report.constants';
import type { PracticeInput } from './report.appointments';

/**
 * 025 US5 (MVP v1.20 §15 *Reporting Amendment* rule 10, definitions *Patient seen*, *New patient*, *Registration*; §21
 * Reporting #10): the patients seen in a period, new to the clinic or returning — the totals count each patient once,
 * each trend row the distinct patients of that row (new when their first completed visit is in it) — and the
 * registrations with how many have had a first visit, by referral source.
 */

interface SeenCounts {
  seen: number;
  new: number;
  returning: number;
}

/** Distinct patients of the rows, and those whose first completed visit is within `range` (both ends included). */
const seenIn = (rows: repo.SeenRow[], range: Range): SeenCounts => {
  const seen = new Set<string>();
  const fresh = new Set<string>();
  for (const row of rows) {
    seen.add(row.patient_id);
    if (row.first_date >= range.from && row.first_date <= range.to) fresh.add(row.patient_id);
  }
  return { seen: seen.size, new: fresh.size, returning: seen.size - fresh.size };
};

const registrationTotals = (rows: repo.RegistrationRow[]) =>
  rows.reduce((sum, row) => ({ count: sum.count + row.count, converted: sum.converted + row.converted }), { count: 0, converted: 0 });

/** 026 (D22, FR-051, US5): imported-patient rows by day, with the period's total. */
const importedOf = (rows: repo.ImportedRow[]) => ({
  total: rows.reduce((sum, row) => sum + row.count, 0),
  rows: rows.map((row) => ({ period: row.day, count: row.count })),
});

/**
 * `GET /reports/patients` — rule 10 (without `generated_at` and `ReportMeta`). `withAcquisition` false (the doctor's own
 * scope) leaves out `converted`, `acquisition` and `imported` (all-scope only, like acquisition).
 */
export const patientsAnswer = async (input: PracticeInput, comparison: Range, withAcquisition: boolean) => {
  const scope: repo.PracticeScope = { organization_id: input.organization_id, branch_id: input.branch_id, provider_id: input.provider_id };
  const window: repo.Period = { timezone: input.timezone, from: input.from, to: input.to };
  const previousWindow: repo.Period = { timezone: input.timezone, ...comparison };
  const [seen, previousSeen, registrations, previousRegistrations, imported] = await Promise.all([
    repo.seenRows(scope, window),
    repo.seenRows(scope, previousWindow),
    repo.registrationRows(scope, window),
    repo.registrationRows(scope, previousWindow),
    withAcquisition ? repo.importedRows(scope, window) : Promise.resolve([] as repo.ImportedRow[]),
  ]);

  const totals = seenIn(seen, input);
  const registered = registrationTotals(registrations);
  const trend = buckets(input.from, input.to, input.group_by, input.week_starts_on).map((bucket) => ({
    ...bucket,
    ...seenIn(
      seen.filter((row) => bucketOf(row.day, input.group_by, input.week_starts_on) === bucket.period),
      bucket
    ),
  }));

  const bySource = new Map<string, repo.RegistrationRow>(registrations.map((row) => [row.source ?? 'not_recorded', row]));
  return {
    ...totals,
    registrations: registered.count,
    converted: withAcquisition ? registered.converted : null,
    previous: { ...seenIn(previousSeen, comparison), registrations: registrationTotals(previousRegistrations).count },
    trend,
    acquisition: withAcquisition
      ? ACQUISITION_SOURCES.map((source) => {
          const row = bySource.get(source);
          const count = row?.count ?? 0;
          return { source, count, share: rate(count, registered.count), converted: row?.converted ?? 0 };
        })
      : null,
    imported: withAcquisition ? importedOf(imported) : null,
  };
};
