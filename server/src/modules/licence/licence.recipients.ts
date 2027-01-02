import { chooseRecipients, type LicenceRecipients } from '../../shared/licence/licence.recipients.rules';
import { readRecipientRows, readSingleOrganizationId } from './licence.repository';

/**
 * The recipient decision, and the rows it is made from.
 *
 * The decision itself is in `shared/licence/licence.recipients.rules.ts`, so the two paths and the fallback can be read without a database; the rows
 * come from this module's repository, which is the only file here that speaks to a table.
 */
export { chooseRecipients, type LicenceRecipients } from '../../shared/licence/licence.recipients.rules';

/** This installation's one clinic, for the warning that has to name it. */
export const singleOrganizationId = readSingleOrganizationId;

/** The people a warning goes to: whoever may write the organisation, with the owners marked. */
export const licenceRecipients = async (organization_id: string): Promise<LicenceRecipients> =>
  chooseRecipients(await readRecipientRows(organization_id));
