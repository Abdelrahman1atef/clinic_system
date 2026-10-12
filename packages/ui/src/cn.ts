/** Joins truthy class fragments with single spaces (a tiny clsx). */
export const cn = (...parts: Array<string | false | null | undefined>): string =>
  parts.filter((p): p is string => typeof p === 'string' && p.length > 0).join(' ');
