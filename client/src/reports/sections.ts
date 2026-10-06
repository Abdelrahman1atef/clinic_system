/**
 * 021 US13 (FR-085) — pure, permission-aware section filtering shared by every report builder. Kept
 * free of `@react-pdf/renderer` so it tests without the lazy PDF chunk (T120).
 */
export type PermissionCheck = (resource: string, action: string) => boolean;

type PermissionPair = readonly [string, string];

export interface SectionSpec<V> {
  /** One grant, or any-of a list, that must be held for this section to appear. */
  permission: PermissionPair | PermissionPair[];
  data: V;
}

const isAllowed = (permission: PermissionPair | PermissionPair[], can: PermissionCheck): boolean => {
  const pairs: PermissionPair[] = Array.isArray(permission[0]) ? (permission as PermissionPair[]) : [permission as PermissionPair];
  return pairs.some(([resource, action]) => can(resource, action));
};

/**
 * Drops every section whose grant the caller does not hold (FR-085 "only sections the user may
 * read"). The result only ever carries keys for sections that were allowed.
 */
export const filterSections = <T>(specs: { [K in keyof T]?: SectionSpec<T[K]> }, can: PermissionCheck): Partial<T> => {
  const result: Partial<T> = {};
  for (const key of Object.keys(specs) as (keyof T)[]) {
    const spec = specs[key];
    if (spec && isAllowed(spec.permission, can)) {
      result[key] = spec.data;
    }
  }
  return result;
};
