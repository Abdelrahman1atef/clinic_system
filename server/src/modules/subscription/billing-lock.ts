import { withLock } from '../../shared/lock';
import { conflict } from '../../shared/errors';

/**
 * 079 WP-07 T068-01 (#1218): the clinic's billing lock, in one place because two modules now take it.
 *
 * One money step per clinic at a time (audit 2026-10-19, AUD-11/16/17): renewals, retries, overdue marks, upgrades, an operator's payment, refund or plan change
 * - and, since #1218, the cancellation that ends a subscription - take this lock at their entry point, never in a helper they call (it is not re-entrant).
 * It is held across gateway and e-invoicing calls, so it is a database lease rather than a row lock, and the gateway's callbacks never take it: a charge's own
 * callback would wait on the charge, so they reconcile through conditional writes instead.
 *
 * The key and the lease live here rather than in `subscription.service` so the platform's cancel route can take the *same* lock without importing that module
 * (which would close a cycle through `subscription.state`). Two modules building `billing:org:<id>:lock` by hand is how two locks that look like one appear.
 */
export const BILLING_LOCK_MS = 5 * 60 * 1000;
export const billingLockKey = (organization_id: string) => `billing:org:${organization_id}:lock`;

/** The same for a person's request: 409 `errors.billing_busy` while another step for the clinic runs. */
export const withBillingLock = async <T>(organization_id: string, fn: () => Promise<T>): Promise<T> => {
  const run = await withLock(billingLockKey(organization_id), BILLING_LOCK_MS, fn);
  if (!run.held) throw conflict('errors.billing_busy');
  return run.value;
};
