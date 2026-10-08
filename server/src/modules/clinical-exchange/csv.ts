/**
 * 021 US14 (clinical_exchange) T134 — the CSV builder of the `format=csv` exports (research R29). Since 024 (research
 * R6) it lives in `shared/csv.ts` (segment exports use it too, with translated headers and the formula guard); the
 * clinical exports call it without options, exactly as before.
 */
export { toCsv } from '../../shared/csv';
