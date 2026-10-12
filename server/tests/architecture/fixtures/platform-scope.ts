/**
 * 027 (research R3, MVP v1.22 §25 P16): repository functions that may legitimately work without a single organisation —
 * a platform read across organisations (`…ForPlatform`) or a job that iterates organisations one at a time (`…ForJob`).
 * `tests/architecture/tenant-scope.test.ts` fails on any other exported repository function whose `organization_id` /
 * `organizationId` parameter is optional, defaulted or nullable, and on any name listed here that does not end in
 * `ForPlatform` or `ForJob`.
 *
 * Keep this list short; every entry is a place where one tenant's data can reach another's reader.
 */
export const PLATFORM_SCOPE_ALLOWED: readonly string[] = [
  // Entries are added by the tasks that create them, e.g. platform-tenant reads (T059) and organisation iteration for jobs (T023).
];
