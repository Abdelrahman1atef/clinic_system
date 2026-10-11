/**
 * 026 US5 (R31, T056): a small RFC 4180 CSV reader for the patient-import file picker — the browser reads and checks
 * the file; the server never parses a spreadsheet (no binary-parsing CVE surface). Mirrors `shared/csv.ts`'s writer
 * (quoted cells, doubled quotes, `\r\n` or `\n` line ends) in the other direction. The separator (`,` or `;`) is
 * detected from the header line alone — some locales export Excel CSVs with `;`.
 */

/** One row of raw cells (never trimmed — normalisation is the server's job). */
export type CsvRow = string[];

const detectSeparator = (headerLine: string): ',' | ';' => {
  const commas = (headerLine.match(/,/g) ?? []).length;
  const semicolons = (headerLine.match(/;/g) ?? []).length;
  return semicolons > commas ? ';' : ',';
};

/** Splits one CSV line into cells, honouring quoted cells that may contain the separator or embedded newlines
 * (the caller has already re-joined any cell split across lines by {@link parseCsv}'s state machine). */
const parseLine = (line: string, separator: string): string[] => {
  const cells: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === separator) {
      cells.push(cell);
      cell = '';
    } else {
      cell += char;
    }
  }
  cells.push(cell);
  return cells;
};

/**
 * Parses a full CSV text (BOM already stripped by the caller) into a header row and data rows. A quoted cell may
 * contain the separator, a double quote (doubled) or an embedded line break — this walks the raw text character by
 * character rather than splitting on `\n` first, so an embedded newline inside quotes never breaks a row in two.
 */
export const parseCsv = (text: string): { header: CsvRow; rows: CsvRow[] } => {
  const firstLineEnd = text.search(/\r\n|\n|\r/);
  const headerLine = firstLineEnd === -1 ? text : text.slice(0, firstLineEnd);
  const separator = detectSeparator(headerLine);

  const lines: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') inQuotes = !inQuotes;
    if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && text[i + 1] === '\n') i++;
      lines.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  if (current !== '') lines.push(current);

  const nonEmpty = lines.filter((l) => l !== '');
  const [header, ...rest] = nonEmpty.map((line) => parseLine(line, separator));
  return { header: header ?? [], rows: rest };
};
