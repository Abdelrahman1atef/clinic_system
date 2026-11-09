import type { Lang } from './lib/spec';
import { GROUPS } from './groups';

/**
 * 062 export harness: the checks that are KNOWN not to pass yet. The run fails on any failure that is not listed here, and ALSO on a listed check that now passes
 * ("expected to fail but passed"), so a tranche that fixes a gap must delete its line, and a regression can never hide behind an old gap. Every line names the tranche
 * of Amendment A6 that closes it. The list ends empty (SC-001).
 */
export interface Gap {
  /** The export id, or `*` for every export. */
  id: string;
  lang?: Lang;
  check: string;
  /** The tranche of Amendment A6 that closes it (`3b` = the Arabic text engine, Amendment A8). */
  tranche: number | string;
  reason: string;
}

export const KNOWN_GAPS: Gap[] = (await Promise.all(GROUPS.map(async (name) => (await import(`./gaps/${name}.ts`)).gaps as Gap[]))).flat();

export const gapFor = (id: string, lang: Lang, check: string): Gap | undefined =>
  KNOWN_GAPS.find((g) => (g.id === '*' || g.id === id) && (g.lang === undefined || g.lang === lang) && g.check === check);
