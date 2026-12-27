import { describe, expect, it } from 'vitest';
import { accountingCellText, formatBasisPoints, isTechnicalColumn, visibleAccountingColumns } from '../../utils/accountingCell';

/**
 * Issue #991: the accounting screens printed the API's units. These are the three shapes that were wrong on screen -
 * a report amount, a payroll amount and a reconciliation amount - plus the identifier columns that should not be there.
 */
describe('an accounting cell shows money as money (#991)', () => {
  it('renders a report amount from minor units, not the integer the API sent', () => {
    const text = accountingCellText('amount_minor', '12000', 'SAR', 'en');
    expect(text).toContain('120.00');
    expect(text).not.toBe('12000');
  });

  it('renders a payroll row the same way, and its expected amount with it', () => {
    expect(accountingCellText('amount_minor', '5000', 'SAR', 'en')).toContain('50.00');
    expect(accountingCellText('expected_minor', '5001', 'SAR', 'en')).toContain('50.01');
  });

  it('renders a reconciliation remaining amount, negative and all', () => {
    const text = accountingCellText('remaining_minor', '-2500', 'SAR', 'en');
    expect(text).toContain('25.00');
    expect(text).toContain('-');
  });

  it('keeps a currency that has three decimals at three', () => {
    expect(accountingCellText('amount_minor', '12345', 'KWD', 'en')).toContain('12.345');
  });

  it('uses the language digits, so Arabic shows Arabic-Indic numerals', () => {
    const arabic = accountingCellText('amount_minor', '12000', 'SAR', 'ar');
    expect(arabic).toMatch(/[٠-٩]/);
    expect(arabic).not.toContain('12000');
  });

  it('turns basis points into a percentage rather than printing the points', () => {
    expect(formatBasisPoints('250', 'en')).toBe('2.5%');
    expect(formatBasisPoints('10000', 'en')).toBe('100%');
    expect(accountingCellText('rate_basis_points', '1250', 'SAR', 'en')).toBe('12.5%');
  });

  it('shows an empty amount as a dash rather than a zero', () => {
    expect(accountingCellText('amount_minor', '', 'SAR', 'en')).toBe('—');
    expect(accountingCellText('amount_minor', null, 'SAR', 'en')).toBe('—');
  });
});

describe('the identifier columns stay in the export (#991)', () => {
  const columns = ['name', 'account_id', 'amount_minor', 'journal_id', 'code', 'component_key'];

  it('hides them unless the reader asked for the full book', () => {
    expect(visibleAccountingColumns(columns, false)).toEqual(['name', 'amount_minor']);
  });

  it('shows every column, in its original order, when the accountant view is on', () => {
    expect(visibleAccountingColumns(columns, true)).toEqual(columns);
  });

  it('knows which keys are identifiers', () => {
    expect(isTechnicalColumn('account_id')).toBe(true);
    expect(isTechnicalColumn('component_key')).toBe(true);
    expect(isTechnicalColumn('code')).toBe(true);
    expect(isTechnicalColumn('amount_minor')).toBe(false);
    expect(isTechnicalColumn('name')).toBe(false);
  });
});
