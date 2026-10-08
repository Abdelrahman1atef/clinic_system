/**
 * 024 contracts/ui.md `ExportSegmentButton` helpers: the export's file name (a mirror of the server's `slugOf` in
 * `segment.export.ts`, used when the browser may not read the response's `Content-Disposition`) and the number of rows a
 * CSV file holds (for the toast).
 */

/** Letters and digits of any script, other runs as one `-`, at most 60 characters; `patients` when nothing is left. */
export const slugOf = (name: string): string =>
  name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '') || 'patients';

/** `segment-<slug>-<YYYY-MM-DD>.csv`. */
export const exportFileName = (segmentName: string, today: string) => `segment-${slugOf(segmentName)}-${today}.csv`;

const BOM = String.fromCharCode(0xfeff);

/** The data rows of a CSV text (record breaks outside quoted cells, the header row not counted). */
export const countCsvRows = (text: string): number => {
  const body = text.startsWith(BOM) ? text.slice(1) : text;
  if (!body) return 0;
  let quoted = false;
  let breaks = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '\n') breaks += 1;
  }
  const lines = body.endsWith('\n') ? breaks : breaks + 1;
  return Math.max(0, lines - 1);
};

/** The file's text (`Blob.text`, else a `FileReader`), or `null` when it cannot be read. */
export const readText = (blob: Blob): Promise<string | null> => {
  if (typeof blob.text === 'function') return blob.text().catch(() => null);
  if (typeof FileReader === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsText(blob);
  });
};
