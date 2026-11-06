/**
 * 058 (MVP v1.58 FR-006): the daily lifecycle step - a request the patient agreed to and finance did not decide within 30 days moves to
 * `expired` and the requester is told. One clinic's failure never stops the others. Registered by the side-effect import in
 * `lifecycle.steps.ts`.
 */
import { logger } from '../../config/logger';
import { runAsOrganization } from '../../shared/request-context';
import { registerLifecycleStep } from '../lifecycle/lifecycle.service';
import * as directory from '../platform-lifecycle/platform-lifecycle.hosts.repository';
import * as service from './additional-cost.service';

export const expireDue = async (now: Date): Promise<Record<string, number>> => {
  const counts = { expired: 0, errors: 0 };
  for (const row of await directory.additionalCostsDue(now)) {
    try {
      if (await runAsOrganization(row.organization_id, () => service.expire(row.id, now))) counts.expired += 1;
    } catch (err) {
      counts.errors += 1;
      logger.warn('Additional cost expiry failed', { requestId: row.id, error: (err as Error).message });
    }
  }
  return counts;
};

registerLifecycleStep('additional-costs', expireDue);
