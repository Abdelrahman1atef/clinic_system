/**
 * 062 export harness: the groups of exports. Each group has a builder file (build/groups), a registry file (registry/) and a gaps file (gaps/), so groups are written and run
 * independently. `HARNESS_GROUPS=money,visit` runs only those (default: all) - and a half-written file of another group can never break your run.
 */
export const ALL_GROUPS = ['visit', 'money', 'clinical', 'shared'] as const;
export const GROUPS: string[] = (process.env.HARNESS_GROUPS ?? ALL_GROUPS.join(',')).split(',').map((g) => g.trim()).filter(Boolean);

/** A run's own folder name: concurrent runs (two sessions) never delete each other's PDFs. */
export const RUN = process.env.HARNESS_RUN ?? '';
export const outDirName = (): string => (RUN ? `.out-${RUN}` : '.out');
