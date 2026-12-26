import { query, type ValidationChain } from 'express-validator';
import { clinicMoney, msg, pagination } from '../../shared/validation';
import { CSV_PARTS, GROUP_BY, SERVICE_GROUPS, type CsvReport } from './report.constants';
import { OVERVIEW_FIGURES } from './report.composition';

/**
 * 025 (MVP v1.20 §15 rules 4, 13, 15; contracts *Common query parameters*): the query chains of the `/reports` routes —
 * malformed values are 422 field errors (`validateRequestWith(422)`); the period rules that need both dates (order,
 * length, day grouping) are checked by the service (`shared/report-periods.ts` `validatePeriod`).
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REPORT_MIN_YEAR = 2000;
const REPORT_MAX_YEAR = 2100;

/** A calendar day `YYYY-MM-DD` that exists (2026-02-30 is refused); a repeated parameter (an array) is refused too. */
const dateQuery = (field: string): ValidationChain =>
  query(field)
    .optional({ values: 'null' })
    .not()
    .isArray()
    .withMessage(msg('validation.invalid_date', field))
    .bail()
    .matches(DATE)
    .withMessage(msg('validation.invalid_date', field))
    .bail()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage(msg('validation.invalid_date', field))
    .bail()
    // Audit 2026-10-19 (A10-01): a year past 9999 made the bucket walk loop forever (`toISOString` turns 10000 into
    // `+010000-…`, which sorts before `9999-…`) and froze the API for every clinic — reports cover 2000–2100 only.
    .custom((value: string) => {
      const year = Number(value.slice(0, 4));
      return year >= REPORT_MIN_YEAR && year <= REPORT_MAX_YEAR;
    })
    .withMessage(msg('validation.invalid_date', field));

const uuidQuery = (field: string): ValidationChain =>
  query(field)
    .optional({ values: 'null' })
    .not()
    .isArray()
    .withMessage(msg('validation.invalid_uuid', field))
    .bail()
    .isUUID()
    .withMessage(msg('validation.invalid_uuid', field));

const oneOf = (field: string, values: readonly string[]): ValidationChain =>
  query(field)
    .optional({ values: 'null' })
    .not()
    .isArray()
    .withMessage(msg('validation.invalid_value', field, { values: values.join(', ') }))
    .bail()
    .isIn([...values])
    .withMessage(msg('validation.invalid_value', field, { values: values.join(', ') }));

/** `fresh=true` recomputes the cached answer (FR-033). */
const fresh = (): ValidationChain =>
  query('fresh').optional({ values: 'null' }).isBoolean().withMessage(msg('validation.invalid_value', 'fresh')).toBoolean(true);

/** `format=csv` sends the table named by `part` as a file (rule 15); without it the answer is JSON. */
const csv = (report: CsvReport): ValidationChain[] => [oneOf('format', ['csv']), oneOf('part', CSV_PARTS[report])];

/** `min_balance` (rule 11): money ≥ 0 with at most the clinic currency's digits (045, §12 rule 36). */
const minBalance = (): ValidationChain => clinicMoney('min_balance', { location: 'query' });

const period = (): ValidationChain[] => [dateQuery('from'), dateQuery('to')];

/** `GET /reports/dashboard` — `branch_id`, `date`, `fresh` (rule 1). */
export const validateDashboard = [uuidQuery('branch_id'), dateQuery('date'), fresh()];

/** `GET /reports/revenue` — rule 5. */
export const validateRevenue = [...period(), oneOf('group_by', GROUP_BY), uuidQuery('branch_id'), uuidQuery('provider_id'), fresh(), ...csv('revenue')];

/** `GET /reports/overview` - 079 WP-13 T081-01: the same period and branch filters the reports it composes take, and nothing else - every other filter belongs to a report, not to the composition. */
export const validateOverview = [...period(), oneOf('group_by', GROUP_BY), uuidQuery('branch_id'), uuidQuery('provider_id'), fresh()];

/**
 * `GET /reports/overview/drill` - 079 WP-13 T081-02: one figure of the overview, by the key it carries there, over the same period and branch filters.
 * The key is checked against the declared figures, so a figure the composition does not have is a field error rather than a 404 that reads like a route
 * that does not exist.
 */
export const validateOverviewDrill = [
  oneOf('figure', OVERVIEW_FIGURES.map((figure) => figure.path)), ...period(), oneOf('group_by', GROUP_BY), uuidQuery('branch_id'), uuidQuery('provider_id'), fresh(),
];

/** `GET /reports/revenue/by-doctor` — rule 6. */
export const validateRevenueByDoctor = [...period(), uuidQuery('branch_id'), uuidQuery('provider_id'), fresh(), ...csv('revenue_by_doctor')];

/** `GET /reports/revenue/by-service` — rule 7. */
export const validateRevenueByService = [
  ...period(), uuidQuery('branch_id'), uuidQuery('provider_id'), oneOf('group', SERVICE_GROUPS), fresh(), ...csv('revenue_by_service'),
];

/** `GET /reports/appointments` — rule 8. */
export const validateAppointments = [...period(), oneOf('group_by', GROUP_BY), uuidQuery('branch_id'), uuidQuery('provider_id'), fresh(), ...csv('appointments')];

/** `GET /reports/no-shows` — rule 9. */
export const validateNoShows = [...period(), uuidQuery('branch_id'), uuidQuery('provider_id'), ...pagination(), fresh(), ...csv('no_shows')];

/** `GET /reports/patients` — rule 10 (no provider filter: a doctor's own practice is their scope). */
export const validatePatients = [...period(), oneOf('group_by', GROUP_BY), uuidQuery('branch_id'), fresh(), ...csv('patients')];

/** `GET /reports/outstanding` — rule 11 (no period: balances as they stand today). */
export const validateOutstanding = [uuidQuery('branch_id'), minBalance(), ...pagination(), fresh(), ...csv('outstanding')];

export const validateHistoricalRefunds = [...period(), uuidQuery('branch_id'), ...pagination()];
