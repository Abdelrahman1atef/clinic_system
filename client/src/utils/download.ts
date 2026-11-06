/**
 * 024 research R6 / 062 FR-050: saves a file the API returned (a `responseType: 'blob'` answer) under the given name.
 * The one implementation lives in the shared kit (`@clinic/ui/download`, the object URL is revoked after a real delay);
 * this re-export keeps the clinic app's import path.
 */
export { saveBlob, openBlobInTab } from '@clinic/ui/download';

/**
 * Audit 2026-10-19 (A6-02): an answer the API sent as JSON (the clinical exports' rows, a FHIR Bundle), as a file for
 * `saveBlob` — pretty-printed, under the given media type (`application/fhir+json` for FHIR).
 */
export const jsonBlob = (data: unknown, type = 'application/json'): Blob => new Blob([JSON.stringify(data, null, 2)], { type });
