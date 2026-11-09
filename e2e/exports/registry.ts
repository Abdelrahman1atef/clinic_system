import type { ExportSpec } from './lib/spec';
import { GROUPS } from './groups';

export { CLINIC, PRINTING_USER } from './registry/common';

/**
 * 062 export harness: what each PDF export promises, one file per group under `registry/` (so groups are added without touching one another). One entry per export (and per
 * state that changes what is promised: a cancelled report, an unconfirmed wording). The text lists are the fixture's own values - the harness proves they reach the page, in the
 * language, in order and on the right side.
 */
const loaded: ExportSpec[] = (await Promise.all(GROUPS.map(async (g) => (await import(`./registry/${g}.ts`)).registry as ExportSpec[]))).flat();

/**
 * The patient line of every document that has one reads name, dash, file number in the language's own order (062 FR-006): drawn left to right, English is name - number and Arabic is
 * number - name (the line runs right to left). A harness that accepted whatever the page drew would hide a line that lost its order, so the order is stated here, once, for all.
 */
const withPatientLine = (spec: ExportSpec): ExportSpec =>
  spec.direction === 'language' && spec.required.en.includes('Sara Ali') && spec.required.en.includes('P-00001')
    ? { ...spec, order: [...(spec.order ?? []), { name: 'patient line', parts: { en: ['Sara Ali', '—', 'P-00001'], ar: ['P-00001', '—', 'سارة علي'] } }] }
    : spec;

export const REGISTRY: ExportSpec[] = loaded.map(withPatientLine);
