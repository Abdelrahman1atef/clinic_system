import * as repo from './platform-installation.repository';
import { AppError, conflict, notFound, validationError } from '../../shared/errors';

/**
 * T031-03 (079 WP-04, G12; OD-42 option 2): the platform records which installation hosts which clinic.
 *
 * Three refusals, each with its own message because they mean different things to the operator reading them:
 *
 *  - the identifier is not one this platform can find - the installation was never minted, or the operator typed the queue namespace instead;
 *  - the clinic does not exist - a registration against nobody is a record with no subject;
 *  - either side is already registered - one clinic hosts one installation, and an installation belongs to one clinic. Re-registering the same
 *    pair is not a refusal: it updates the row, so a retried request after a timeout is safe.
 *
 * What this does **not** do: it does not verify a signature. Option 2's credential is the installation's key pair, and the platform's side of it is
 * the public key it now holds against the clinic; a proof-of-possession ceremony belongs to the licence path (T033), not to the act of recording
 * where an installation lives.
 */
export interface Registration {
  identifier: string;
  organization_id: string;
  registered_at: Date | null;
  registered_by: string | null;
}

export const register = async (input: { identifier: string; organizationId: string }, actor: { id: string }): Promise<Registration> => {
  const identity = await repo.findByIdentifier(input.identifier);
  if (!identity) {
    throw validationError([{ field: 'identifier', key: 'errors.installation_unknown' }]);
  }
  if (!(await repo.organizationExists(input.organizationId))) throw notFound('errors.organization_not_found');

  if (identity.organization_id && identity.organization_id !== input.organizationId) {
    throw conflict('errors.installation_registered_elsewhere');
  }
  const clinic = await repo.findByOrganization(input.organizationId);
  if (clinic && clinic.identifier !== input.identifier) {
    throw conflict('errors.organization_already_registered');
  }

  await repo.register({ identifier: input.identifier, organizationId: input.organizationId, registeredBy: actor.id });
  const after = await repo.findByIdentifier(input.identifier);
  if (!after) throw new AppError(500, 'errors.internal_server_error');
  return { identifier: after.identifier, organization_id: after.organization_id as string, registered_at: after.registered_at, registered_by: after.registered_by };
};

export const view = async (identifier: string): Promise<Registration> => {
  const identity = await repo.findByIdentifier(identifier);
  if (!identity || !identity.organization_id) throw notFound('errors.installation_not_registered');
  return { identifier: identity.identifier, organization_id: identity.organization_id, registered_at: identity.registered_at, registered_by: identity.registered_by };
};

export const unregister = async (identifier: string): Promise<void> => {
  const identity = await repo.findByIdentifier(identifier);
  if (!identity) throw notFound('errors.installation_unknown');
  await repo.unregister(identifier);
};
