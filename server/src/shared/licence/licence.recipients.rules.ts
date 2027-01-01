/**
 * Who hears that the clinic's paid period is ending, as a pure function of the roles that are filled.
 *
 * Separate from the query for the reason the identity rules are separate from the repository: the decision has two paths and one of them is a fallback,
 * and a fallback that is only readable through a database is a fallback nobody checks. The query lives in `licence.recipients.ts`.
 */
export interface LicenceRecipients {
  /** `owner` when the role was filled; `managers` when the fallback was used; `none` when the organisation has nobody to tell. */
  path: 'owner' | 'managers' | 'none';
  user_ids: string[];
}

/**
 * The Owner when there is one; otherwise everyone who may write the organisation.
 *
 * The fallback is deliberate: a warning nobody receives is worse than a warning four people receive. It is not silent either - the caller logs which
 * path was taken and how many people it reached, because "nobody was found" and "four people were found" look identical from the outside.
 */
export const chooseRecipients = (rows: { user_id: string; is_owner: boolean }[]): LicenceRecipients => {
  const owners = [...new Set(rows.filter((row) => row.is_owner).map((row) => row.user_id))];
  if (owners.length > 0) return { path: 'owner', user_ids: owners };
  const managers = [...new Set(rows.map((row) => row.user_id))];
  return managers.length > 0 ? { path: 'managers', user_ids: managers } : { path: 'none', user_ids: [] };
};
