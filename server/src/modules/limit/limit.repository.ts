// 028: counts and override rows of one organisation read by the audited bypass client — the guard must see every row of the
// organisation whichever request context it runs in, and the operator's console writes overrides for any clinic.
import type { LimitKey, Prisma } from '@prisma/client';
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `bypassPrisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

/**
 * The reads the guard makes while it holds the clinic's lock take the lock transaction's client (`tx`): the lock transaction already holds one
 * connection of the bypass pool, and a read on `bypassPrisma` inside it needed a second one - several clinics guarding at once (as many as the pool
 * has connections) each held one and waited for another, so every guard stalled until the pool timeout. Without a `db` they use the pool.
 */
export type Reader = Prisma.TransactionClient;

export const findOrganization = (organization_id: string, db: Reader = bypassPrisma) =>
  db.organization.findUnique({
    where: { id: organization_id },
    select: { id: true, name: true, timezone: true, locale: true, logo_bytes: true, trial_ends_at: true, plan: { select: { id: true, code: true, name: true, name_ar: true, limits: true } } },
  });

export const findOverrides = (organization_id: string, now: Date, db: Reader = bypassPrisma) =>
  db.tenantLimitOverride.findMany({ where: { organization_id, ends_at: { gt: now } }, orderBy: { limit_key: 'asc' } });

export const findOverride = (organization_id: string, limit_key: LimitKey) =>
  bypassPrisma.tenantLimitOverride.findUnique({ where: { organization_id_limit_key: { organization_id, limit_key } } });

export const upsertOverride = (organization_id: string, limit_key: LimitKey, data: { value: bigint | null; reason: string; ends_at: Date; set_by: string }) =>
  bypassPrisma.tenantLimitOverride.upsert({
    where: { organization_id_limit_key: { organization_id, limit_key } },
    create: { organization_id, limit_key, ...data },
    update: { ...data, updated_at: new Date() },
  });

export const deleteOverride = async (organization_id: string, limit_key: LimitKey): Promise<boolean> =>
  (await bypassPrisma.tenantLimitOverride.deleteMany({ where: { organization_id, limit_key } })).count > 0;

/** Overrides of either kind that end within the window — the operator's *ending soon* list. */
export const findEnding = async (from: Date, to: Date) => {
  const [limits, features] = await Promise.all([
    bypassPrisma.tenantLimitOverride.findMany({
      where: { ends_at: { gt: from, lte: to } },
      select: { organization_id: true, limit_key: true, value: true, reason: true, ends_at: true, organization: { select: { name: true } } },
    }),
    bypassPrisma.tenantFeatureOverride.findMany({
      where: { ends_at: { gt: from, lte: to } },
      select: { organization_id: true, key: true, enabled: true, reason: true, ends_at: true, organization: { select: { name: true } } },
    }),
  ]);
  return { limits, features };
};

/** Every clinic but a deleted one (034) — the overview counts the rest. */
export const findOrganizationIds = async (): Promise<string[]> =>
  (await bypassPrisma.organization.findMany({ where: { status: { not: 'deleted' } }, select: { id: true }, orderBy: { created_at: 'asc' } })).map((o) => o.id);

/** How many limit overrides end within the window (the overview tile). */
export const countEndingSoon = async (from: Date, to: Date): Promise<number> => {
  const [limits, features] = await Promise.all([
    bypassPrisma.tenantLimitOverride.count({ where: { ends_at: { gt: from, lte: to } } }),
    bypassPrisma.tenantFeatureOverride.count({ where: { ends_at: { gt: from, lte: to } } }),
  ]);
  return limits + features;
};

// ---- counts ------------------------------------------------------------------------------------------------------------

// 031 (§6 rule 25): an invited person holds a seat from the invitation on, so a link cannot overrun the plan when accepted.
export const countActiveUsers = (organization_id: string, db: Reader = bypassPrisma) => db.user.count({ where: { organization_id, status: { in: ['active', 'invited'] } } });
export const countActiveProviders = (organization_id: string, db: Reader = bypassPrisma) =>
  db.user.count({ where: { organization_id, status: { in: ['active', 'invited'] }, is_provider: true } });
export const countActiveBranches = (organization_id: string, db: Reader = bypassPrisma) => db.branch.count({ where: { organization_id, status: 'active' } });

/**
 * Messages created in [from, to) that were written. A skipped one never left the clinic and is not counted - nor is one that failed because the
 * number or address on file is unusable (audit T2-5, `message.fail.invalid_recipient` = `FAIL.invalid_recipient`): no provider was ever called.
 */
export const countMessages = (organization_id: string, from: Date, to: Date, db: Reader = bypassPrisma) =>
  db.message.count({
    where: {
      branch: { organization_id },
      status: { not: 'skipped' },
      NOT: { status: 'failed', error_message: 'message.fail.invalid_recipient' },
      created_at: { gte: from, lt: to },
    },
  });

/** Stored bytes: documents (archived ones too — the file is still stored) plus the images (logo, staff photos, patient photos). */
export const sumStorageBytes = async (organization_id: string, db: Reader = bypassPrisma): Promise<number> => {
  const [documents, logo, avatars, photos] = await Promise.all([
    db.document.aggregate({ where: { branch: { organization_id } }, _sum: { file_size: true } }),
    db.organization.findUnique({ where: { id: organization_id }, select: { logo_bytes: true } }),
    db.user.aggregate({ where: { organization_id }, _sum: { avatar_bytes: true } }),
    db.patient.aggregate({ where: { branch: { organization_id } }, _sum: { photo_bytes: true } }),
  ]);
  return Number(documents._sum.file_size ?? 0) + (logo?.logo_bytes ?? 0) + Number(avatars._sum.avatar_bytes ?? 0) + Number(photos._sum.photo_bytes ?? 0);
};

/** The people the 80 % / 100 % e-mails go to: the clinic's active Owners. */
export const findOwners = (organization_id: string) =>
  bypassPrisma.user.findMany({
    where: { organization_id, status: 'active', user_roles: { some: { role: { slug: 'owner' } } } },
    select: { id: true, email: true },
    orderBy: { created_at: 'asc' },
  });

// ---- the serialising lock ----------------------------------------------------------------------------------------------

/**
 * Runs `fn` while holding a transaction-scoped advisory lock per kind (sorted, so two guards never wait on each other in
 * opposite order). `fn` commits its own writes before the lock transaction ends, so the next guard — in this process or
 * another — recounts after them. `fn` gets the lock transaction's client for the guard's own reads (see `Reader`); the creating write it
 * runs goes through its own client and connection, as before.
 */
export const withLocks = <T>(organization_id: string, kinds: readonly string[], fn: (tx: Reader) => Promise<T>): Promise<T> =>
  bypassPrisma.$transaction(
    async (tx) => {
      for (const kind of [...kinds].sort()) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${organization_id}:${kind}`}, 0))`;
      }
      return fn(tx);
    },
    { timeout: 30_000, maxWait: 30_000 }
  );

// ---- monthly notice claims (#387) --------------------------------------------------------------------------------------

/**
 * Takes this month's notice for `tag`; true when this caller's insert won.
 *
 * The unique key is the whole of the mutual exclusion - a conflict means somebody else has this month - so two callers cannot
 * both send. The bypass client, like every other read and write in this module: the claim is about the organisation the caller
 * names, whichever request context it runs in, and a clinic's own machine has no Redis to keep it in.
 */
export const claimNotice = async (organization_id: string, month: string, tag: string): Promise<boolean> => {
  try {
    await bypassPrisma.limitNoticeClaim.create({ data: { organization_id, month, tag } });
    return true;
  } catch (err) {
    // `P2002`: the unique key refused the insert. Read off the error's own code rather than importing the Prisma value here,
    // which is the same shape the layering rule asks for everywhere else.
    if ((err as { code?: unknown })?.code === 'P2002') return false;
    throw err;
  }
};

/** Gives the month back, so a plan change or an override change re-arms the notices. */
export const clearNoticeClaims = (organization_id: string, month: string): Promise<{ count: number }> =>
  bypassPrisma.limitNoticeClaim.deleteMany({ where: { organization_id, month } });
