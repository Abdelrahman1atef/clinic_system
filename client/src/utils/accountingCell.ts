import { formatMoney } from './money';
import { fromMinor, minorDigits } from './currencyUnits';

/**
 * Issue #991: the accounting screens printed the API's own units.
 *
 * Every amount the accounting API returns is an integer in the currency's minor units (`amount_minor`, `total_minor`,
 * `balance_minor`), and every rate is in basis points (`rate_basis_points`). The screens labelled the column "in minor
 * units" and printed the integer, so a column headed "amount (minor units)" showed `12000` where the clinic means
 * SAR 120.00 - not a labelling problem but a wrong number on screen.
 *
 * This module is the one place that knows which key is which. A key ending `_minor` is money, a key ending
 * `_basis_points` is a percentage, a key ending `_id` (or one of the few internal keys that are not) is an identifier
 * that belongs in the export and not on the screen unless the reader asked for the full book.
 */

/** Amounts: the API's integer minor units, named `..._minor`. */
const isMoneyKey = (key: string): boolean => /_minor$/.test(key);

/** Rates: basis points, named `..._basis_points` (100 basis points = 1%). */
const isBasisPointsKey = (key: string): boolean => /_basis_points$/.test(key);

/** Identifiers that do not end in `_id` but are just as internal. */
const OTHER_IDENTIFIER_KEYS = new Set(['code', 'component_key', 'line_number', 'dimension_code', 'batch_key']);

/** A key whose value identifies a row to the database rather than to a person. */
export const isIdentifierKey = (key: string): boolean => /_id$/.test(key) || OTHER_IDENTIFIER_KEYS.has(key);

/** A column that only a reader keeping the full book needs: identifiers, and the raw unit columns they carry. */
export const isTechnicalColumn = (key: string): boolean => isIdentifierKey(key);

/** Basis points written as the percentage a person reads: 250 → "2.5%", 1250 → "12.5%", 10000 → "100%". */
export const formatBasisPoints = (value: number | string, language: string): string => {
  const percent = Number(value) / 100;
  const locale = language === 'ar' ? 'ar-SA-u-nu-arab' : 'en-GB';
  const text = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Number.isFinite(percent) ? percent : 0);
  return `${text}${language === 'ar' ? '٪' : '%'}`;
};

/**
 * The text a cell shows. Money becomes the clinic's currency with its own decimals, a rate becomes a percentage, and
 * anything else is shown as it came - except that an amount is never printed as a bare integer when its key says it is
 * money, which is the whole point of the issue.
 */
export const accountingCellText = (key: string, value: unknown, currency: string, language: string): string => {
  if (value === null || value === undefined || value === '') return '—';
  const text = String(value);
  if (isMoneyKey(key)) {
    const minor = Number(text);
    if (!Number.isFinite(minor)) return text;
    return formatMoney(fromMinor(minor, minorDigits(currency)), currency, language);
  }
  if (isBasisPointsKey(key)) {
    const points = Number(text);
    if (!Number.isFinite(points)) return text;
    return formatBasisPoints(points, language);
  }
  return text;
};

/** The columns a reader sees: everything, or everything but the identifiers when the full book is not asked for. */
export const visibleAccountingColumns = (keys: string[], showTechnical: boolean): string[] =>
  showTechnical ? keys : keys.filter((key) => !isTechnicalColumn(key));
