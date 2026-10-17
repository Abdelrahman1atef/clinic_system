/**
 * 027 (MVP v1.22 §25 P11, FR-005–FR-009): the clinic requests that stay available while an organisation is suspended or
 * cancelled although they are not GET/HEAD — they change nothing, or only what the user needs to leave. Everything else
 * that is not a read is refused with 403 `errors.organization_read_only`. Paths are relative to `/api/v1`; `:param`
 * stands for one path segment. `tests/tenant-status/routes-inventory.test.ts` walks every mounted clinic route and fails
 * if a write is neither refused nor listed here.
 */
export const READ_LIKE_WRITES: readonly string[] = [
  'POST /patients/search',
  'POST /segments/preview',
  'POST /segments/:id/export',
  'POST /clinical-exports/cohort',
  'POST /client-errors',
  'POST /auth/logout',
  'POST /auth/support-session/end',
];

const compiled = READ_LIKE_WRITES.map((entry) => {
  const [method, pattern] = entry.split(' ');
  return { method, regex: new RegExp(`^${pattern.replace(/:\w+/g, '[^/]+')}$`) };
});

/** True when `method` + `path` (relative to `/api/v1`, no query) is one of the listed read-like writes. */
export const isReadLikeWrite = (method: string, path: string): boolean => {
  const normalised = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return compiled.some((c) => c.method === method.toUpperCase() && c.regex.test(normalised));
};

export const SAFE_METHODS: readonly string[] = ['GET', 'HEAD', 'OPTIONS'];
