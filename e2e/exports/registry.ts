import type { ExportSpec } from './lib/spec';
import { GROUPS } from './groups';

export { CLINIC, PRINTING_USER } from './registry/common';

/**
 * 062 export harness: what each PDF export promises, one file per group under `registry/` (so groups are added without touching one another). One entry per export (and per
 * state that changes what is promised: a cancelled report, an unconfirmed wording). The text lists are the fixture's own values - the harness proves they reach the page, in the
 * language, in order and on the right side.
 */
export const REGISTRY: ExportSpec[] = (await Promise.all(GROUPS.map(async (g) => (await import(`./registry/${g}.ts`)).registry as ExportSpec[]))).flat();
