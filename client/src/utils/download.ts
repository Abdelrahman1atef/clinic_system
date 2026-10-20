/**
 * 024 research R6 (contracts/ui.md `utils/download.ts`): saves a file the API returned (a `responseType: 'blob'` answer)
 * under the given name — the segment CSV export and the 021 clinical exports. The link is put in the document for the
 * click (some browsers ignore a click on a detached link) and removed at once; the object URL is released on the next
 * task, once the browser has started the download.
 */
export const saveBlob = (blob: Blob, fileName: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
};

/**
 * Audit 2026-10-19 (A6-02): an answer the API sent as JSON (the clinical exports' rows, a FHIR Bundle), as a file for
 * `saveBlob` — pretty-printed, under the given media type (`application/fhir+json` for FHIR).
 */
export const jsonBlob = (data: unknown, type = 'application/json'): Blob => new Blob([JSON.stringify(data, null, 2)], { type });
