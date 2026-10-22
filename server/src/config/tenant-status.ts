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
  // 032 (MVP v1.27 §25 rules B9, B14): a clinic suspended for an unpaid subscription, or cancelled, can still pay, save a
  // new card or subscribe again — the only way out (an operator suspension is refused by the subscription service).
  'POST /subscription/checkout',
  'POST /subscription/pay',
  'POST /subscription/card',
  // 034 (MVP v1.30 §25 L2, L6, L11): a suspended or cancelled clinic can still take its data, answer the deletion and
  // keep its data-protection register (legal duties that do not wait for the account).
  'POST /tenant-exports',
  'POST /tenant-exports/:id/download-link',
  'POST /tenant-deletion/confirm',
  'POST /tenant-deletion/withdraw',
  'POST /data-requests',
  'PATCH /data-requests/:id',
  'POST /data-requests/:id/extend',
  // 035 (MVP v1.31 §6 rule 30): leaving a read-only clinic for the person's other clinic changes nothing here.
  'POST /auth/switch',
];

/**
 * 034 (MVP v1.30 §25 L7, L9): while a cancelled clinic's content is being removed, only these still pass — they change
 * no clinic data. An export, a payment or a data request started then would outlive the run (or reactivate the clinic).
 */
export const WRITES_DURING_DELETION: readonly string[] = [
  'POST /patients/search',
  'POST /segments/preview',
  'POST /client-errors',
  'POST /auth/logout',
  'POST /auth/support-session/end',
];

const compile = (list: readonly string[]) =>
  list.map((entry) => {
    const [method, pattern] = entry.split(' ');
    return { method, regex: new RegExp(`^${pattern.replace(/:\w+/g, '[^/]+')}$`) };
  });

const matcher = (list: readonly string[]) => {
  const compiled = compile(list);
  return (method: string, path: string): boolean => {
    const normalised = path.length > 1 ? path.replace(/\/+$/, '') : path;
    return compiled.some((c) => c.method === method.toUpperCase() && c.regex.test(normalised));
  };
};

/** True when `method` + `path` (relative to `/api/v1`, no query) is one of the listed read-like writes. */
export const isReadLikeWrite = matcher(READ_LIKE_WRITES);

/** True when `method` + `path` still passes while the clinic's content is being removed. */
export const isAllowedDuringDeletion = matcher(WRITES_DURING_DELETION);

export const SAFE_METHODS: readonly string[] = ['GET', 'HEAD', 'OPTIONS'];
