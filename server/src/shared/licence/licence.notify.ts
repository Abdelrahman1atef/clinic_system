import * as notificationService from '../../modules/notification/notification.service';
import type { LicenceAssessment } from './licence.rules';
import type { LicenceRecipients } from './licence.recipients.rules';

/**
 * Delivering the Owner's warning, and saying which path it took.
 *
 * The watch calls this once per window; the record of which windows have been shown lives on the disk beside the clock (`licence-state.json`), so the
 * once-per-window rule is enforced where the record is rather than by a timer that might restart. This function's own job is to find the people, hand
 * the notification service the keys and the values, and report what happened - including how many people it reached, because "nobody was found" and
 * "four people were found" look identical from outside unless somebody says which.
 */
export interface NotifyDeps {
  recipients: (organization_id: string) => Promise<LicenceRecipients>;
  notify: (user_ids: readonly string[], input: { organization_id: string; warning: 'advance' | 'final'; paid_through: string; days: number }) => Promise<number>;
  logger: (line: string) => void;
}

export interface NotifyOutcome {
  path: LicenceRecipients['path'];
  delivered: number;
}

export const notifyLicenceWarning = async (
  input: { organization_id: string; assessment: LicenceAssessment; paidThrough: string; warning: 'advance' | 'final' },
  deps: NotifyDeps,
): Promise<NotifyOutcome> => {
  const recipients = await deps.recipients(input.organization_id);
  if (recipients.path === 'none') {
    // Said at warn level: an organisation with nobody who can write it is a broken clinic, and this is the one notice that would never be read.
    deps.logger(`licence: the ${input.warning} warning had nobody to deliver to in ${input.organization_id}`);
    return { path: 'none', delivered: 0 };
  }
  const delivered = await deps.notify(recipients.user_ids, {
    organization_id: input.organization_id,
    warning: input.warning,
    paid_through: input.paidThrough,
    days: input.assessment.daysRemaining,
  });
  // Which path, and how many: the fallback to managers is correct but it is not the same fact as an owner having been found.
  deps.logger(`licence: the ${input.warning} warning went to ${recipients.path} (${recipients.user_ids.length} recipient${recipients.user_ids.length === 1 ? '' : 's'}), ${delivered} delivered`);
  return { path: recipients.path, delivered };
};
