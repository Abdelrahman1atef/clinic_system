export interface BankCsvRow {
  line_number: number;
  transaction_id: string | null;
  date: string;
  amount_minor: string;
  reference: string | null;
  description: string | null;
}

export interface BankCsvIssue {
  line_number: number;
  code: 'missing_header' | 'missing_column' | 'malformed_csv' | 'invalid_date' | 'invalid_amount' | 'missing_identity' | 'duplicate_identity';
}

export interface BankCsvPreview {
  rows: BankCsvRow[];
  issues: BankCsvIssue[];
}

/** Parse quoted CSV fields without accepting malformed rows or converting money through floating point. */
function parseCsv(text: string): Array<{ line_number: number; values: string[] }> {
  const records: Array<{ line_number: number; values: string[] }> = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let afterQuote = false;
  let line = 1;
  let rowLine = 1;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') { quoted = false; afterQuote = true; }
      else { field += char; if (char === '\n') line += 1; }
    } else if (afterQuote && char !== ',' && char !== '\n' && char !== '\r' && !/\s/.test(char)) {
      throw new Error('malformed_csv');
    } else if (afterQuote && /\s/.test(char) && char !== ',' && char !== '\n' && char !== '\r') {
      continue;
    } else if (char === '"') {
      if (field.length) throw new Error('malformed_csv');
      quoted = true;
    } else if (char === ',') {
      row.push(field); field = ''; afterQuote = false;
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((cell) => cell.length > 0)) records.push({ line_number: rowLine, values: row });
      row = []; afterQuote = false;
      line += 1; rowLine = line;
    } else field += char;
  }
  if (quoted) throw new Error('malformed_csv');
  row.push(field);
  if (row.some((cell) => cell.length > 0)) records.push({ line_number: rowLine, values: row });
  return records;
}

const dateOk = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};

const MAX_SIGNED_MINOR = 9_223_372_036_854_775_807n;
function decimalMinor(value: string, digits: number): string | null {
  const match = /^(-?)(0|[1-9]\d{0,18})(?:\.(\d+))?$/.exec(value.trim());
  if (!match || digits < 0 || digits > 6) return null;
  const fraction = match[3] ?? '';
  if (fraction.length > digits) return null;
  const scale = 10n ** BigInt(digits);
  const absolute = BigInt(match[2]) * scale + BigInt((fraction + '0'.repeat(digits)).slice(0, digits) || '0');
  const limit = match[1] === '-' ? MAX_SIGNED_MINOR + 1n : MAX_SIGNED_MINOR;
  if (absolute > limit) return null;
  return `${match[1] === '-' && absolute !== 0n ? '-' : ''}${absolute}`;
}

/**
 * Preview a bank CSV using required ISO date and decimal amount columns. The row identity is either a bank transaction id,
 * or the stable statement id plus source line number. Applying imports and deciding matches belong to the reconciliation service.
 */
export function previewBankCsv(text: string, options: { minor_digits: number; statement_id?: string }): BankCsvPreview {
  const input = text.replace(/^\uFEFF/, '');
  let records: Array<{ line_number: number; values: string[] }>;
  try { records = parseCsv(input); }
  catch { return { rows: [], issues: [{ line_number: 1, code: 'malformed_csv' }] }; }
  if (!records.length) return { rows: [], issues: [{ line_number: 1, code: 'missing_header' }] };
  const headers = records[0].values.map((h) => h.trim().toLowerCase());
  const dateIndex = headers.indexOf('date');
  const amountIndex = headers.indexOf('amount');
  const transactionIndex = headers.indexOf('transaction_id');
  const referenceIndex = headers.indexOf('reference');
  const descriptionIndex = headers.indexOf('description');
  const missing = [dateIndex < 0 && 'date', amountIndex < 0 && 'amount'].filter(Boolean);
  if (missing.length) return { rows: [], issues: missing.map(() => ({ line_number: 1, code: 'missing_column' as const })) };
  const rows: BankCsvRow[] = [];
  const issues: BankCsvIssue[] = [];
  const transactionIds = new Set<string>();
  for (let i = 1; i < records.length; i += 1) {
    const record = records[i];
    const values = record.values;
    const line_number = record.line_number;
    if (values.length !== headers.length) { issues.push({ line_number, code: 'malformed_csv' }); continue; }
    const date = (values[dateIndex] ?? '').trim();
    const amount_minor = decimalMinor(values[amountIndex] ?? '', options.minor_digits);
    if (!dateOk(date)) { issues.push({ line_number, code: 'invalid_date' }); continue; }
    if (amount_minor === null || amount_minor === '0') { issues.push({ line_number, code: 'invalid_amount' }); continue; }
    const transaction_id = transactionIndex >= 0 ? (values[transactionIndex] ?? '').trim() || null : null;
    if (!transaction_id && !options.statement_id) { issues.push({ line_number, code: 'missing_identity' }); continue; }
    if (transaction_id && transactionIds.has(transaction_id)) { issues.push({ line_number, code: 'duplicate_identity' }); continue; }
    if (transaction_id) transactionIds.add(transaction_id);
    rows.push({
      line_number, transaction_id, date, amount_minor,
      reference: referenceIndex >= 0 ? (values[referenceIndex] ?? '').trim() || null : null,
      description: descriptionIndex >= 0 ? (values[descriptionIndex] ?? '').trim() || null : null,
    });
  }
  return { rows, issues };
}
