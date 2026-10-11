import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/** 026 (FR-017, R16): the database half of `GET /health/ready` — never throws, resolves `false` on any failure. */
export const pingDatabase = async (): Promise<boolean> => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
};

/**
 * 026 (R20, FR-027, `src/cli/verify-restore.ts`): one row count per table, keyed by the actual database table name
 * (`@@map`), through the Prisma Client's own model delegates — no raw SQL, so this stays outside the no-unescaped-SQL
 * guard (`tests/architecture/security.test.ts` rule 4). Every model in the schema is counted; a model with no
 * matching delegate (there is none today) is skipped rather than failing the whole manifest.
 */
export const tableRowCounts = async (): Promise<Record<string, number>> => {
  const counts: Record<string, number> = {};
  for (const model of Prisma.dmmf.datamodel.models) {
    const delegateName = model.name.charAt(0).toLowerCase() + model.name.slice(1);
    const delegate = (prisma as unknown as Record<string, { count?: () => Promise<number> }>)[delegateName];
    if (!delegate || typeof delegate.count !== 'function') continue;
    const tableName = model.dbName ?? model.name;
    counts[tableName] = await delegate.count();
  }
  return counts;
};

/** 026 (R20, `src/cli/verify-restore.ts`): the migrations Prisma considers successfully applied, name only. */
export const appliedMigrationNames = async (): Promise<string[]> => {
  const rows = await prisma.$queryRaw<
    { migration_name: string }[]
  >`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`;
  return rows.map((r) => r.migration_name);
};

/**
 * 026 (R20, `src/cli/verify-restore.ts`): every storage key a restored database still expects to find —
 * documents (every one, including archived) and the image keys on organisations, users and patients (§16 rule 13 —
 * only values `shared/images.ts` wrote carry the `images/` prefix; older free-text `logo`/`avatar` values are not
 * storage keys and are left out by the caller).
 */
export const storageKeysInUse = async (): Promise<{ documents: string[]; images: string[] }> => {
  const documents = await prisma.document.findMany({ select: { file_path: true } });
  const [organizations, users, patients] = await Promise.all([
    prisma.organization.findMany({ select: { logo: true } }),
    prisma.user.findMany({ select: { avatar: true } }),
    prisma.patient.findMany({ select: { photo_key: true } }),
  ]);
  const images = [
    ...organizations.map((o) => o.logo),
    ...users.map((u) => u.avatar),
    ...patients.map((p) => p.photo_key),
  ].filter((key): key is string => typeof key === 'string' && key.length > 0);
  return { documents: documents.map((d) => d.file_path), images };
};

export default prisma;
