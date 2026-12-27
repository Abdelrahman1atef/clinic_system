import { Prisma, type OrganizationStatus, type OrganizationType, type StatusCause } from '@prisma/client';
// 028: cross-organisation by design — the audited bypass client (tests/architecture/bypass-usage.test.ts).
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `bypassPrisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

/**
 * 027 (contracts/platform-api.md *Operate*, MVP v1.22 §25 P1, FR-027–FR-031): what the operator console reads about
 * organisations. These are the platform's own cross-organisation reads (`…ForPlatform`): they return COUNTS, names,
 * settings and staff metadata — never a patient, an appointment, a note, a message body or any clinical value. The
 * list is one query with a LATERAL join on the latest usage row, so it does not grow with the number of clinics.
 */

export interface TenantFilters {
  q?: string;
  status?: OrganizationStatus;
  type?: OrganizationType;
  country?: string;
}

export interface TenantRowRecord {
  id: string;
  name: string;
  name_ar: string | null;
  slug: string;
  type: OrganizationType;
  country: string;
  status: OrganizationStatus;
  branches: number;
  active_users: number;
  patients: number;
  messages_month: number;
  storage_bytes: bigint;
  created_at: Date;
  last_activity_at: Date | null;
}

const likePattern = (q: string): string => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const whereOf = (f: TenantFilters): Prisma.Sql => {
  const parts: Prisma.Sql[] = [];
  if (f.status) parts.push(Prisma.sql`o."status" = ${f.status}::"OrganizationStatus"`);
  if (f.type) parts.push(Prisma.sql`o."type" = ${f.type}::"OrganizationType"`);
  if (f.country) parts.push(Prisma.sql`o."country" = ${f.country.toUpperCase()}`);
  if (f.q?.trim()) {
    const like = likePattern(f.q.trim());
    parts.push(Prisma.sql`(
      o."name" ILIKE ${like} OR o."name_ar" ILIKE ${like} OR o."slug" ILIKE ${like}
      OR EXISTS (
        SELECT 1 FROM "users" u
        JOIN "user_roles" ur ON ur."user_id" = u."id"
        JOIN "roles" r ON r."id" = ur."role_id" AND r."slug" = 'owner'
        WHERE u."organization_id" = o."id" AND u."email" ILIKE ${like}
      )
    )`);
  }
  return parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, ' AND ')}` : Prisma.empty;
};

const SELECT_ROW = Prisma.sql`
  SELECT o."id", o."name", o."name_ar", o."slug", o."type", o."country", o."status", o."created_at",
         COALESCE(u."branches", 0)::int AS "branches",
         COALESCE(u."active_users", 0)::int AS "active_users",
         COALESCE(u."patients", 0)::int AS "patients",
         COALESCE(u."storage_bytes", 0)::bigint AS "storage_bytes",
         (SELECT COALESCE(SUM(m."messages_whatsapp" + m."messages_sms" + m."messages_email"), 0)::int
            FROM "tenant_usage_daily" m
           WHERE m."organization_id" = o."id" AND m."date" >= date_trunc('month', now())::date) AS "messages_month",
         (SELECT MAX(x."last_login_at") FROM "users" x WHERE x."organization_id" = o."id") AS "last_activity_at"
    FROM "organizations" o
    LEFT JOIN LATERAL (
      SELECT t."branches", t."active_users", t."patients", t."storage_bytes"
        FROM "tenant_usage_daily" t WHERE t."organization_id" = o."id" ORDER BY t."date" DESC LIMIT 1
    ) u ON true`;

export const listForPlatform = (filters: TenantFilters, skip: number, take: number) =>
  bypassPrisma.$queryRaw<TenantRowRecord[]>`${SELECT_ROW} ${whereOf(filters)} ORDER BY o."created_at" DESC, o."id" DESC LIMIT ${take} OFFSET ${skip}`;

export const countForPlatform = async (filters: TenantFilters): Promise<number> => {
  const rows = await bypassPrisma.$queryRaw<Array<{ count: number }>>`SELECT COUNT(*)::int AS "count" FROM "organizations" o ${whereOf(filters)}`;
  return rows[0]?.count ?? 0;
};

export const findRowForPlatform = async (id: string): Promise<TenantRowRecord | null> => {
  const rows = await bypassPrisma.$queryRaw<TenantRowRecord[]>`${SELECT_ROW} WHERE o."id" = ${id}::uuid`;
  return rows[0] ?? null;
};

export const findProfile = (id: string) =>
  bypassPrisma.organization.findUnique({
    where: { id },
    select: { email: true, phone: true, currency: true, timezone: true, locale: true, status_changed_at: true, status_cause: true, trial_ends_at: true, plan: { select: { id: true, code: true, name: true, name_ar: true, limits: true } } },
  });

/** The Owners of a clinic, by name and e-mail (a clinic's staff metadata, not patient data). */
export const findOwners = (organization_id: string) =>
  bypassPrisma.user.findMany({
    where: { organization_id, status: 'active', user_roles: { some: { role: { slug: 'owner' } } } },
    select: { first_name: true, last_name: true, email: true },
    orderBy: { created_at: 'asc' },
  });

export const findStaff = (organization_id: string) =>
  bypassPrisma.user.findMany({
    where: { organization_id },
    select: {
      id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, email: true, status: true, last_login_at: true, identity_id: true,
      // 035 (§6 rule 31): the second factor is the person's.
      identity: { select: { mfa_enrolled_at: true } },
      user_roles: { select: { role: { select: { slug: true } } } },
    },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });

export const findBranches = (organization_id: string) =>
  bypassPrisma.branch.findMany({
    where: { organization_id },
    select: { id: true, name: true, name_ar: true, code: true, country: true, is_main: true, status: true },
    orderBy: [{ is_main: 'desc' }, { created_at: 'asc' }],
  });

export const findStatusHistory = (organization_id: string) =>
  bypassPrisma.organizationStatusChange.findMany({
    where: { organization_id },
    select: { from_status: true, to_status: true, reason: true, created_at: true, platform_admin: { select: { id: true, name: true } } },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
  });

/** Whether the clinic's Owner requires a second factor of everyone (the staff list's *required* state). */
export const findMfaRequiredForAll = async (id: string): Promise<boolean> =>
  (await bypassPrisma.organization.findUnique({ where: { id }, select: { mfa_required_for_all: true } }))?.mfa_required_for_all ?? false;

export const exists = async (id: string): Promise<boolean> => (await bypassPrisma.organization.count({ where: { id } })) > 0;

// ---- the overview ------------------------------------------------------------------------------------------------------

export const countByStatusForPlatform = async (): Promise<Record<string, number>> => {
  const groups = await bypassPrisma.organization.groupBy({ by: ['status'], _count: { _all: true } });
  return Object.fromEntries(groups.map((g) => [g.status, g._count._all]));
};

export const countCreatedSinceForPlatform = (since: Date) => bypassPrisma.organization.count({ where: { created_at: { gte: since } } });

/** Messages created since `since`, per channel, across every clinic (counts only). */
export const countMessagesSinceForPlatform = async (since: Date): Promise<Record<string, number>> => {
  const groups = await bypassPrisma.message.groupBy({ by: ['channel'], where: { created_at: { gte: since } }, _count: { _all: true } });
  return Object.fromEntries(groups.map((g) => [g.channel, g._count._all]));
};

// ---- the lifecycle (MVP v1.22 §25 P10–P14) ------------------------------------------------------------------------------

export const findStatusOf = async (id: string): Promise<OrganizationStatus | null> =>
  (await bypassPrisma.organization.findUnique({ where: { id }, select: { status: true } }))?.status ?? null;

/**
 * Moves the organisation to `to` and writes the history row in one transaction. The update is conditional on the status
 * the caller read (`from`), so two operators acting at once cannot both win. Returns false when the status moved first.
 */
export interface StatusChangeOptions {
  /** Why: an operator's decision (default) or the trial running out (028). */
  cause?: StatusCause;
  /** The moment recorded as the change (the daily job passes its own clock). */
  at?: Date;
  /** Sets (a date) or clears (null) the trial end together with the status; undefined leaves it alone. */
  trial_ends_at?: Date | null;
}

export const applyStatusChange = (
  id: string,
  from: OrganizationStatus,
  to: OrganizationStatus,
  reason: string,
  platform_admin_id: string | null,
  options: StatusChangeOptions = {}
): Promise<boolean> =>
  bypassPrisma.$transaction(async (tx) => {
    const cause = options.cause ?? 'operator';
    const at = options.at ?? new Date();
    const moved = await tx.organization.updateMany({
      where: { id, status: from },
      data: { status: to, status_changed_at: at, status_cause: cause, ...(options.trial_ends_at !== undefined ? { trial_ends_at: options.trial_ends_at } : {}) },
    });
    if (moved.count !== 1) return false;
    await tx.organizationStatusChange.create({ data: { organization_id: id, from_status: from, to_status: to, reason, cause, platform_admin_id, created_at: at } });
    return true;
  });

/** Clinics still trialing whose trial ends in [from, before) - the overview tile *trials ending this week*. */
export const countTrialsEnding = (from: Date, before: Date) =>
  bypassPrisma.organization.count({ where: { status: 'trialing', trial_ends_at: { gte: from, lt: before } } });

/** The lifecycle facts the trial rules need: status, why, and when the trial ends. */
export const findTrialState = (id: string) =>
  bypassPrisma.organization.findUnique({ where: { id }, select: { status: true, status_cause: true, trial_ends_at: true, status_changed_at: true } });

/** Moves the end of the trial (a trialing clinic extended in place). */
export const setTrialEnd = (id: string, trial_ends_at: Date) => bypassPrisma.organization.update({ where: { id }, data: { trial_ends_at }, select: { id: true } });

export const findPlanByCode = (code: string) => bypassPrisma.plan.findFirst({ where: { code }, select: { id: true, code: true, status: true } });

/** Active clinic users who are not Owners — the sessions that end at once when the clinic is cancelled. */
export const findNonOwnerUserIds = async (organization_id: string): Promise<string[]> =>
  (
    await bypassPrisma.user.findMany({
      where: { organization_id, NOT: { user_roles: { some: { role: { slug: 'owner' } } } } },
      select: { id: true },
    })
  ).map((u) => u.id);

// ---- creating a clinic (MVP v1.22 §25 P15) -------------------------------------------------------------------------------

export const slugTaken = async (slug: string): Promise<boolean> => (await bypassPrisma.organization.count({ where: { slug } })) > 0;

export const ownerEmailTaken = async (email: string): Promise<boolean> =>
  // 035 (§6 rule 28): a person with this e-mail exists anywhere (e-mails are stored lower case).
  (await bypassPrisma.identity.count({ where: { email: email.trim().toLowerCase() } })) > 0;

export const createOrganizationRow = (data: Prisma.OrganizationUncheckedCreateInput) => bypassPrisma.organization.create({ data });

/** The first history row of a new clinic: `null -> active`, with the creating operator. */
export const recordCreated = (organization_id: string, reason: string, platform_admin_id: string | null, to_status: OrganizationStatus = 'active') =>
  bypassPrisma.organizationStatusChange.create({ data: { organization_id, from_status: null, to_status, reason, platform_admin_id } });

/**
 * Undoes a half-made clinic (the all-or-nothing rule): deletes every row that carries the organisation id, in as many
 * passes as foreign keys need, then the organisation itself. Used only on a clinic created seconds ago by the same call.
 */
export const purgeOrganization = async (organization_id: string): Promise<void> => {
  const models = Prisma.dmmf.datamodel.models.filter((m) => m.name !== 'Organization' && m.name !== 'Lead' && m.fields.some((f) => f.name === 'organization_id' && f.kind === 'scalar'));
  let pending = models.map((m) => m.name.charAt(0).toLowerCase() + m.name.slice(1));
  for (let pass = 0; pass < 6 && pending.length > 0; pass += 1) {
    const failed: string[] = [];
    for (const delegate of pending) {
      try {
        await (bypassPrisma as unknown as Record<string, { deleteMany: (a: unknown) => Promise<unknown> }>)[delegate].deleteMany({ where: { organization_id } });
      } catch {
        failed.push(delegate);
      }
    }
    pending = failed;
  }
  await bypassPrisma.organization.delete({ where: { id: organization_id } });
};

// ---- plan assignment (028 US3, MVP v1.23 §25 P34) ---------------------------------------------------------------------------

export const findPlan = (id: string) => bypassPrisma.plan.findUnique({ where: { id }, select: { id: true, code: true, name: true, name_ar: true, status: true } });

export const findPlanId = async (organization_id: string): Promise<string | null> =>
  (await bypassPrisma.organization.findUnique({ where: { id: organization_id }, select: { plan_id: true } }))?.plan_id ?? null;

/** Moves the clinic to the plan and writes the history row in one transaction; null when the clinic's plan moved first. */
export const applyPlanChange = (organization_id: string, from_plan_id: string, to_plan_id: string, reason: string, platform_admin_id: string | null) =>
  bypassPrisma.$transaction(async (tx) => {
    const moved = await tx.organization.updateMany({ where: { id: organization_id, plan_id: from_plan_id }, data: { plan_id: to_plan_id } });
    if (moved.count !== 1) return null;
    return tx.organizationPlanChange.create({ data: { organization_id, from_plan_id, to_plan_id, reason, platform_admin_id } });
  });

export const findPlanHistory = (organization_id: string) =>
  bypassPrisma.organizationPlanChange.findMany({
    where: { organization_id },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: 100,
    select: {
      id: true, from_plan_id: true, to_plan_id: true, reason: true, note: true, created_at: true,
      from_plan: { select: { code: true, name: true, name_ar: true } },
      to_plan: { select: { code: true, name: true, name_ar: true } },
      platform_admin: { select: { name: true } },
    },
  });
