import { previewBankCsv } from '../../src/modules/accounting/bank-csv';

describe('bank CSV preview parsing', () => {
  it('parses quoted UTF-8/CRLF rows into exact minor units and uses source line identity when transaction ids are absent', () => {
    const preview = previewBankCsv('\uFEFFdate,amount,reference,description\r\n2026-01-02,97.00,SET-1,"Card settlement, batch 4"\r\n2026-01-03,-3.00,SET-2,"Processing fee"', {
      minor_digits: 2, statement_id: 'stmt-jan',
    });
    expect(preview).toEqual({ rows: [
      { line_number: 2, transaction_id: null, date: '2026-01-02', amount_minor: '9700', reference: 'SET-1', description: 'Card settlement, batch 4' },
      { line_number: 3, transaction_id: null, date: '2026-01-03', amount_minor: '-300', reference: 'SET-2', description: 'Processing fee' },
    ], issues: [] });
  });

  it('keeps valid rows and isolates invalid dates, excess precision, zero values, missing identity and malformed CSV', () => {
    const preview = previewBankCsv([
      'date,amount,transaction_id',
      '2026-02-28,10.01,tx-1',
      '2026-02-30,2.00,tx-2',
      '2026-02-01,0.001,tx-3',
      '2026-02-02,0.00,tx-4',
      '2026-02-03,1.00,',
    ].join('\n'), { minor_digits: 2 });
    expect(preview.rows).toEqual([{ line_number: 2, transaction_id: 'tx-1', date: '2026-02-28', amount_minor: '1001', reference: null, description: null }]);
    expect(preview.issues).toEqual([
      { line_number: 3, code: 'invalid_date' }, { line_number: 4, code: 'invalid_amount' },
      { line_number: 5, code: 'invalid_amount' }, { line_number: 6, code: 'missing_identity' },
    ]);
    expect(previewBankCsv('date,amount\n2026-01-01,"12.00', { minor_digits: 2, statement_id: 'stmt' }).issues)
      .toEqual([{ line_number: 1, code: 'malformed_csv' }]);
    expect(previewBankCsv('date,amount\n2026-01-01,"12.00"bad', { minor_digits: 2, statement_id: 'stmt' }).issues)
      .toEqual([{ line_number: 1, code: 'malformed_csv' }]);
  });

  it('rejects missing columns and decimal exponents without rounding', () => {
    expect(previewBankCsv('date,reference\n2026-01-01,r', { minor_digits: 2, statement_id: 'stmt' }).issues)
      .toEqual([{ line_number: 1, code: 'missing_column' }]);
    expect(previewBankCsv('date,amount,transaction_id\n2026-01-01,1e2,tx', { minor_digits: 2 }).issues)
      .toEqual([{ line_number: 2, code: 'invalid_amount' }]);
  });

  it('keeps stable physical line identities and flags duplicate bank transaction ids in an overlapping CSV', () => {
    const preview = previewBankCsv('date,amount,transaction_id\n\n2026-03-01,10.00,deposit-9\n2026-03-01,10.00,deposit-9', { minor_digits: 2 });
    expect(preview.rows).toEqual([{ line_number: 3, transaction_id: 'deposit-9', date: '2026-03-01', amount_minor: '1000', reference: null, description: null }]);
    expect(preview.issues).toEqual([{ line_number: 4, code: 'duplicate_identity' }]);
  });
});
