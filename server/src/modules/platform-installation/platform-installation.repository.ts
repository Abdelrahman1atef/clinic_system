// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

/**
 * T031-03 (079 WP-04): the installation's registration, on the identity row the mint wrote.
 *
 * The bypass client because a registration names a clinic before any request context exists for it - the platform operator's own session carries
 * no organisation. It reads and writes three columns of one row and nothing else; the architecture test that lists cross-module edges into bypass
 * users (`tests/architecture/bypass-transitive.test.ts`) already allows `modules/platform-*` for this reason.
 */
export interface RegistrationRow {
  identifier: string;
  organization_id: string | null;
  registered_at: Date | null;
  registered_by: string | null;
}

export const findByIdentifier = async (identifier: string): Promise<RegistrationRow | null> => {
  const rows = await bypassPrisma.$queryRaw<RegistrationRow[]>`
    SELECT "identifier", "organization_id", "registered_at", "registered_by"
      FROM "installation_identities" WHERE "identifier" = ${identifier}
  `;
  return rows[0] ?? null;
};

export const findByOrganization = async (organizationId: string): Promise<RegistrationRow | null> => {
  const rows = await bypassPrisma.$queryRaw<RegistrationRow[]>`
    SELECT "identifier", "organization_id", "registered_at", "registered_by"
      FROM "installation_identities" WHERE "organization_id" = CAST(${organizationId} AS uuid)
  `;
  return rows[0] ?? null;
};

/**
 * True when the clinic exists and is not deleted - a registration against a clinic nobody can open is a record with no subject.
 *
 * The `deleted_at` clause is the half that makes the sentence true. A deleted clinic is tombstoned rather than removed, so `WHERE "id"` alone answered
 * yes for it, and the middleware that refuses an action on a deleted clinic is mounted on `/tenants/:id/...` and never sees `/installations`.
 */
export const organizationExists = async (organizationId: string): Promise<boolean> => {
  const rows = await bypassPrisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "organizations" WHERE "id" = CAST(${organizationId} AS uuid) AND "deleted_at" IS NULL`;
  return rows.length === 1;
};

/**
 * The uuid columns are cast explicitly: a bound JavaScript string reaches Postgres as `text`, and `text = uuid` is not an operator - the first run of
 * these cases failed with P2010 for exactly that reason.
 *
 * Records the registration. The unique index on `organization_id` and the primary key on the row are the guarantees; this writes and lets a
 * violation surface, because a caller that raced another registration should be told it lost rather than be silently overwritten.
 */
export const register = async (input: { identifier: string; organizationId: string; registeredBy: string }): Promise<void> => {
  await bypassPrisma.$executeRaw`
    UPDATE "installation_identities"
       SET "organization_id" = CAST(${input.organizationId} AS uuid), "registered_at" = CURRENT_TIMESTAMP, "registered_by" = ${input.registeredBy}
     WHERE "identifier" = ${input.identifier}
  `;
};

/** Unregisters: the clinic is gone, or an operator moved the installation. The identity and its key are untouched. */
export const unregister = async (identifier: string): Promise<void> => {
  await bypassPrisma.$executeRaw`
    UPDATE "installation_identities"
       SET "organization_id" = NULL, "registered_at" = NULL, "registered_by" = NULL
     WHERE "identifier" = ${identifier}
  `;
};
