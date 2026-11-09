/**
 * 062 FR-041: the headings of an exchange file's Excel sheet - the keys of the rows, translated (`exchange.columns.<key>`); a key without a translation is shown as words, never as the
 * internal key.
 */
export const exchangeHeaders = (rows: Record<string, unknown>[], t: (key: string, options?: Record<string, unknown>) => string): Record<string, string> => {
  const keys = new Set<string>();
  for (const row of rows) for (const key of Object.keys(row)) if (key !== 'id') keys.add(key);
  return Object.fromEntries([...keys].map((key) => [key, t(`exchange.columns.${key}`, { defaultValue: key.replace(/_/g, ' ') })]));
};
