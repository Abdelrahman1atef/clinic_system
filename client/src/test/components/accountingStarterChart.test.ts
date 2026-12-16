/**
 * The chart the accounting setup screen sends is a constant, so nothing exercised it until it reached a real API: it
 * carried the same code on two accounts, and the API refuses a chart with duplicate codes, which made the one screen that
 * can create a book answer 422 for every clinic (#132).
 *
 * This holds the constant to the API's own rules, read from the server's files rather than restated here, so a new
 * account cannot bring back a duplicate, an unknown source mapping, or a mapping whose account class is wrong.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { starterChart } from '../../components/accounting/AccountingSetup';

// `__dirname` rather than `import.meta.url`: the sibling locale and placeholder tests read repository files the same way.
const accountingDir = path.resolve(__dirname, '../../../../server/src/modules/accounting');

/** `SOURCE_MAPPING_TYPES` in `server/src/modules/accounting/accounting-mappings.ts`: one `key: 'class',` per line. */
const mappingSource = fs.readFileSync(path.join(accountingDir, 'accounting-mappings.ts'), 'utf8');
const mappingTypes = Object.fromEntries(
  [...mappingSource.matchAll(/^\s{2}(\w+): '(asset|liability|equity|revenue|expense)',$/gm)].map((match) => [match[1], match[2]]),
);

describe('the accounting starter chart the setup screen sends', () => {
  it('reads the server mapping table it is checked against', () => {
    // If the table's shape changes, the checks below would pass by checking nothing. Fail loudly instead.
    expect(Object.keys(mappingTypes).length).toBeGreaterThanOrEqual(26);
    expect(mappingTypes.cash_drawer).toBe('asset');
    expect(mappingTypes.payroll_expense).toBe('expense');
  });

  it('has a chart to send', () => {
    expect(starterChart.length).toBeGreaterThan(0);
  });

  it('gives every account its own code', () => {
    const codes = starterChart.map((account) => account.code);
    expect(codes.filter((code, index) => codes.indexOf(code) !== index)).toEqual([]);
  });

  it('uses only the account types the API accepts', () => {
    const allowed = ['asset', 'liability', 'equity', 'revenue', 'expense'];
    expect(starterChart.filter((account) => !allowed.includes(account.type)).map((account) => account.code)).toEqual([]);
  });

  it('names a source mapping the server knows, in the account class the server requires', () => {
    const wrong: string[] = [];
    for (const account of starterChart) {
      const mapping = account.source_mapping;
      if (!mapping) continue;
      const requiredClass = mappingTypes[mapping];
      if (requiredClass !== account.type) wrong.push(`${account.code} ${mapping} needs ${requiredClass ?? 'an unknown key'} but is ${account.type}`);
    }
    expect(wrong).toEqual([]);
  });

  it('fits the field limits the request validator enforces', () => {
    const tooLong = starterChart
      .filter((account) => account.code.length > 40 || account.name_en.length > 160 || account.name_ar.length > 160 || account.statement_key.length > 80)
      .map((account) => account.code);
    expect(tooLong).toEqual([]);
    expect(starterChart.filter((account) => typeof account.is_control !== 'boolean').map((account) => account.code)).toEqual([]);
    expect(starterChart.filter((account) => !account.name_en.trim() || !account.name_ar.trim() || !account.statement_key.trim()).map((account) => account.code)).toEqual([]);
  });
});
