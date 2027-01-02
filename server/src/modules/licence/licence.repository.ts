import prisma from '../../config/db';
import * as identity from '../../shared/installation-identity/installation-identity.repository';
import { publicKeyFingerprint, type LocalIdentity } from '../../shared/licence/licence.rules';

/**
 * The licence module's read of the installation identity row - the one piece of persistence this module has.
 *
 * A licence binds to that row and to nothing else: the identifier it was sold to and the fingerprint of the public key minted at install. The read
 * lives here rather than in the service because the service's job is to decide what the facts add up to, and this is one of the facts - and because
 * the row belongs to another module, so the one place that reaches for it should be a file whose whole purpose is reaching for it.
 *
 * A row that cannot be read is `null`, not an exception. The state machine answers `unbound` for that, which tells the Owner the identity is the
 * problem - and a machine with a broken identity row is exactly the one that must not be told its licence is invalid.
 */
export const readIdentity = async (): Promise<LocalIdentity | null> => {
  try {
    const row = await identity.read();
    if (!row) return null;
    return { identifier: row.identifier, publicKeyFingerprint: publicKeyFingerprint(row.publicKey) };
  } catch {
    return null;
  }
};

/** This installation's one clinic. A desktop install holds exactly one organisation; null means the database has none, which the caller reports. */
export const readSingleOrganizationId = async (): Promise<string | null> => {
  const organization = await prisma.organization.findFirst({ select: { id: true } });
  return organization?.id ?? null;
};

/** Everyone who may write the organisation, with the owners marked. One query, so the two paths cannot see different sets of people. */
export const readRecipientRows = async (organizationId: string): Promise<Array<{ user_id: string; is_owner: boolean }>> => {
  const rows = await prisma.userRole.findMany({
    where: {
      organization_id: organizationId,
      user: { status: 'active' },
      OR: [
        { role: { slug: 'owner' } },
        { role: { role_permissions: { some: { permission: { resource: 'organization', action: 'write' } } } } },
      ],
    },
    select: { user_id: true, role: { select: { slug: true } } },
  });
  return rows.map((row) => ({ user_id: row.user_id, is_owner: row.role.slug === 'owner' }));
};
