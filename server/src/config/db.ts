import { AsyncLocalStorage } from 'async_hooks';
import fs from 'fs';
import { Prisma, PrismaClient } from '@prisma/client';
import { currentOrganizationId } from '../shared/request-context';
import { bypassDb } from './db-bypass';
import { logger } from './logger';

/**
 * 028 (research R1, MVP v1.23 §25 P57–P60, constitution 1.4.0): the application client. Every query it runs while an
 * organisation is in the request context (`shared/request-context.ts` — a request gets it from `authenticate`, a job or
 * worker from `runAsOrganization`) travels in one transaction that first sets the transaction-local
 * `app.organization_id`, which the row-level policies match. With no organisation in the context the query runs
 * unchanged and every protected table answers nothing (fail closed). Cross-organisation work uses the audited bypass
 * client (`config/db-bypass.ts`) instead — never this one.
 */
export const basePrisma = new PrismaClient();

const SET_ORGANIZATION = (organizationId: string) =>
  basePrisma.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;

/**
 * Audit 2026-10-19 (AUD-14): a query through this client while the same async flow holds an interactive transaction
 * (`prisma.$transaction(fn)` below) takes a *second* pooled connection — under a burst every connection can end up held
 * by a transaction waiting for one more. Each such call site is reported once per process (a warning; with
 * `DB_NESTED_QUERY_LOG=<file>`, also a line in that file — the audit's full-suite run lists them) so it can move onto `tx`.
 */
const transactionScope = new AsyncLocalStorage<true>();
const reportedNested = new Set<string>();

/**
 * F1 (audit TEN-04, C1-07): under the test runner such a call from application code (`src/`) throws instead of warning, so a new one
 * cannot slip in - every transaction in the code base keeps its queries on `tx`. `DB_NESTED_QUERY_LOG=<file>` switches that off and
 * collects the call sites instead (the audit's full-suite run); `DB_NESTED_QUERY_STRICT=true` throws whatever the caller (the
 * detector's own test). A call with no `src/` frame (a test's own query) is reported only.
 */
export const nestedQueryIsFatal = (caller: string, env: NodeJS.ProcessEnv = process.env): boolean =>
  env.DB_NESTED_QUERY_STRICT === 'true' || (env.NODE_ENV === 'test' && !env.DB_NESTED_QUERY_LOG && caller !== 'unknown');

const reportNested = (model: string | undefined, operation: string) => {
  const caller = (new Error().stack ?? '').split('\n').find((line) => /[\\/]src[\\/]/.test(line) && !/[\\/]config[\\/]db\./.test(line))?.trim() ?? 'unknown';
  const key = `${model ?? 'raw'}.${operation} ${caller}`;
  if (nestedQueryIsFatal(caller)) {
    throw new Error(`AUD-14: ${model ?? 'raw'}.${operation} ran on a second connection inside a transaction (${caller}) - use the transaction client`);
  }
  if (reportedNested.has(key)) return;
  reportedNested.add(key);
  logger.warn('Query on a second connection inside a transaction', { model: model ?? null, operation, caller });
  const file = process.env.DB_NESTED_QUERY_LOG;
  if (file) fs.appendFileSync(file, `${key}\n`);
};

const scoped = basePrisma.$extends({
  query: {
    // Model operations and raw queries alike. `$transaction([...])` batches (set + query) are Prisma's own RLS pattern.
    async $allOperations({ args, query, operation, model }) {
      if (transactionScope.getStore()) reportNested(model, operation);
      const organizationId = currentOrganizationId();
      if (!organizationId) return query(args);
      const [, result] = await basePrisma.$transaction([SET_ORGANIZATION(organizationId), query(args) as never]);
      return result;
    },
  },
});

/**
 * `$transaction(fn)` hands the callback a *base* transaction client (the extension never wraps it, so the callback
 * keeps its atomicity) after setting the organisation once for the whole transaction. The array form is refused: its
 * statements could not carry the setting (an architecture test also keeps it out of `src/`).
 */
// Properties a caller assigned (`jest.spyOn(prisma, '$disconnect')` in the suites) win over the client's own.
const assigned = new Map<PropertyKey, unknown>();

const prisma = new Proxy(scoped, {
  get(target, property, receiver) {
    if (assigned.has(property)) return assigned.get(property);
    if (property === '$transaction') {
      return (input: unknown, options?: Parameters<PrismaClient['$transaction']>[1]) => {
        if (typeof input !== 'function') {
          throw new Error('prisma.$transaction([...]) is not supported — use the callback form (row-level security)');
        }
        const organizationId = currentOrganizationId();
        return basePrisma.$transaction(
          (tx) =>
            transactionScope.run(true, async () => {
              if (organizationId) await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
              return (input as (client: Prisma.TransactionClient) => Promise<unknown>)(tx);
            }),
          options as never
        );
      };
    }
    const value = Reflect.get(target, property, receiver);
    return typeof value === 'function' ? value.bind(target) : value;
  },
  set(_target, property, value) {
    assigned.set(property, value);
    return true;
  },
  deleteProperty(_target, property) {
    assigned.delete(property);
    return true;
  },
}) as unknown as PrismaClient;

/** 026 (FR-017, R16): the database half of `GET /health/ready` — never throws, resolves `false` on any failure. */
export const pingDatabase = async (): Promise<boolean> => {
  try {
    await basePrisma.$queryRaw`SELECT 1`;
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
  // Every base table in `public`, which is the set `deploy/backup/backup.sh` counts into the manifest - not every Prisma model. The session and rate-limit stores
  // are tables with no model by design (079), so a model-based list reported a restored `auth_sessions` as "missing" in the restore drill while the manifest had
  // counted it. Counting the catalogue also means a table that loses its model is still verified.
  const tables = await bypassDb.$queryRaw<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'
    ORDER BY table_name`;
  const counts: Record<string, number> = {};
  for (const { table_name } of tables) {
    // The identifier is not user input: it comes from `information_schema` in the statement above, and every `"` in it is doubled. It has to be an identifier -
    // there is no parameter that can stand where a table name goes - and the statement is still a `Prisma.sql` tagged template, so the SQL guard can read it.
    const identifier = Prisma.raw(`"${table_name.replace(/"/g, '""')}"`);
    const [row] = await bypassDb.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM ${identifier}`);
    counts[table_name] = Number(row.n);
  }
  return counts;
};

/** 026 (R20, `src/cli/verify-restore.ts`): the migrations Prisma considers successfully applied, name only. */
export const appliedMigrationNames = async (): Promise<string[]> => {
  const rows = await bypassDb.$queryRaw<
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
  const documents = await bypassDb.document.findMany({ select: { file_path: true } });
  const [organizations, users, patients] = await Promise.all([
    bypassDb.organization.findMany({ select: { logo: true } }),
    bypassDb.user.findMany({ select: { avatar: true } }),
    bypassDb.patient.findMany({ select: { photo_key: true } }),
  ]);
  const images = [
    ...organizations.map((o) => o.logo),
    ...users.map((u) => u.avatar),
    ...patients.map((p) => p.photo_key),
  ].filter((key): key is string => typeof key === 'string' && key.length > 0);
  return { documents: documents.map((d) => d.file_path), images };
};

export default prisma;

/**
 * Runs a request transaction only for the tenant established by authentication middleware. Unlike the audited
 * cross-tenant context override in shared/tenant-tx, a caller cannot choose a different organization here.
 */
export const withRequestOrganization = <T>(organizationId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => {
  if (!organizationId || currentOrganizationId() !== organizationId) {
    throw new Error('Request organization does not match the authenticated tenant context');
  }
  return prisma.$transaction(fn);
};

/**
 * 028 (research R1): the role the application connects as must not bypass row-level security. Production refuses to
 * start otherwise (also when no bypass URL is configured — `config/env.ts`); development only warns, because a developer
 * database is often owned by a superuser until `npm run db:roles` has been run.
 */
export const assertApplicationRoleIsSafe = async (
  report: { production: boolean; warn: (message: string) => void }
): Promise<void> => {
  // D3 P1: the cross-organisation roles bypass the policies through membership of `clinic_rls_bypass` (a permissive policy per table), so
  // the application role must be neither a superuser, nor BYPASSRLS, nor a member of that group - directly or inherited.
  const rows = await basePrisma.$queryRaw<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean; bypass_member: boolean }[]>`
    SELECT rolname, rolsuper, rolbypassrls,
           (EXISTS (SELECT 1 FROM pg_roles g WHERE g.rolname = 'clinic_rls_bypass') AND pg_has_role(current_user, 'clinic_rls_bypass', 'MEMBER')) AS bypass_member
    FROM pg_roles WHERE rolname = current_user`;
  const role = rows[0];
  if (role && !role.rolsuper && !role.rolbypassrls && !role.bypass_member) return;
  const how = role?.rolsuper || role?.rolbypassrls ? 'bypasses row-level security (superuser or BYPASSRLS)' : 'is a member of clinic_rls_bypass';
  const message = `The application database role "${role?.rolname ?? 'unknown'}" ${how} — connect as clinic_app (npm run db:roles)`;
  if (report.production) throw new Error(message);
  report.warn(message);
};
