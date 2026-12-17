// T038-02 (079 WP-05): the custody view the screen reads, and the one write path, used by `cli/custody-record.ts` rather than by a route.
import * as repository from './backup-key.repository';
import * as rules from './backup-key.rules';

/** The refusal the CLI prints and the API never sees: the application cannot write a custody row at all. */
export class CustodyRefusal extends Error {
  constructor(public readonly code: rules.CustodyRefusal) {
    super(code);
  }
}

export const custody = async (): Promise<rules.CustodyView> => rules.view(await repository.history());

/**
 * Records one fact about custody. The rules refuse first (`backup-key.rules.ts`), so a change with one approver or the same person twice never
 * reaches the database - and the database refuses it too, as a second line rather than the only one.
 *
 * `proven_recipient_matches_env` is what the installation can check for itself: whether the recipient being recorded is the one this installation
 * encrypts to. When the server does not know its own recipient the answer is `null`, which the screen shows as "not checked" rather than as a no.
 */
export const record = async (input: rules.CustodyInput) => {
  const refusal = rules.check(input);
  if (refusal) throw new CustodyRefusal(refusal);
  const envRecipient = process.env.BACKUP_AGE_RECIPIENT?.trim() || null;
  const matches = envRecipient ? envRecipient === input.recipient.trim() : null;
  return repository.create({
    recorded_by: input.recorded_by.trim(),
    kind: input.kind,
    recipient: input.recipient.trim(),
    previous_recipient: input.previous_recipient?.trim() || null,
    approver_one: input.approver_one?.trim() || null,
    approver_two: input.approver_two?.trim() || null,
    reason: input.reason?.trim() || null,
    proven_recipient_matches_env: matches,
    proven_drill_at: input.proven_drill_at ?? null,
    attested_second_copy: input.attested_second_copy ?? null,
    attested_second_copy_place: input.attested_second_copy_place?.trim() || null,
    attested_holder_primary: input.attested_holder_primary?.trim() || null,
    attested_holder_second: input.attested_holder_second?.trim() || null,
    attested_checked_at: input.attested_checked_at ?? null,
  });
};
