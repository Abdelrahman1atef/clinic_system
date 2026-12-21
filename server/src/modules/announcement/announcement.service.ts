import type { AnnouncementRoles, AnnouncementSeverity, Prisma } from '@prisma/client';
import redis from '../../config/redis';
import { logger } from '../../config/logger';
import { AppError, notFound } from '../../shared/errors';
import { cacheConfigured, cacheKey } from '../../shared/cache';
import * as repo from './announcement.repository';

/**
 * 028 US14 (FR-063, FR-064, MVP v1.23 §25 P55-P56, research R9): bilingual announcements the console posts to clinics. An
 * announcement has a window, a severity, an audience (every clinic, or any mix of plans, specialties and chosen clinics) and
 * a role audience. Active, matching ones reach the clinic bell through the alerts seam (`announcement.alerts.ts`), in the
 * reader's language; critical ones also ride `GET /auth/status` for the status banner. The matching list is cached per clinic
 * for 60 s beside a global version key that a change bumps.
 */
export const CACHE_TTL_SECONDS = 60;
const VERSION_KEY = 'announcements:version';

export interface Audience {
  all: boolean;
  plan_ids: string[];
  specialty_ids: string[];
  organization_ids: string[];
}

export type AnnouncementState = 'scheduled' | 'live' | 'ended';
export type Language = 'en' | 'ar';

export interface AnnouncementInput {
  title: string;
  title_ar: string;
  body: string;
  body_ar: string;
  severity: AnnouncementSeverity;
  audience: Partial<Audience>;
  roles?: AnnouncementRoles;
  starts_at: Date;
  ends_at: Date;
  dismissible?: boolean;
}

export type AnnouncementPatch = Partial<AnnouncementInput>;

/** Who is reading: the signed-in clinic user, their language and their role slugs. */
export interface Reader {
  id: string;
  organization_id: string;
  language: Language;
  roles: string[];
}

const window_ = () => new AppError(422, 'errors.announcement_window', { code: 'announcement_window' });
const invalid = (field: string) => new AppError(422, 'errors.validation_error', [{ field, key: 'validation.invalid_value' }]);

export const normaliseAudience = (audience: Partial<Audience> | null | undefined): Audience => {
  const unique = (values: unknown) => [...new Set(Array.isArray(values) ? (values as string[]) : [])];
  return {
    all: audience?.all === true,
    plan_ids: unique(audience?.plan_ids),
    specialty_ids: unique(audience?.specialty_ids),
    organization_ids: unique(audience?.organization_ids),
  };
};

const audienceOf = (value: Prisma.JsonValue): Audience => normaliseAudience(value as Partial<Audience>);

type Row = NonNullable<Awaited<ReturnType<typeof repo.findById>>>;

export const stateOf = (row: Pick<Row, 'starts_at' | 'ends_at' | 'ended_at'>, now: Date): AnnouncementState =>
  row.ended_at || row.ends_at <= now ? 'ended' : row.starts_at > now ? 'scheduled' : 'live';

const present = (row: Row, now: Date = new Date()) => ({
  id: row.id,
  title: row.title,
  title_ar: row.title_ar,
  body: row.body,
  body_ar: row.body_ar,
  severity: row.severity,
  audience: audienceOf(row.audience),
  roles: row.roles,
  starts_at: row.starts_at,
  ends_at: row.ends_at,
  dismissible: row.dismissible,
  created_by: row.created_by,
  ended_at: row.ended_at,
  state: stateOf(row, now),
  created_at: row.created_at,
  updated_at: row.updated_at,
});

// ---- the console ------------------------------------------------------------------------------------------------------------

/** Every referenced plan, specialty and clinic must exist (a typo must not silently match nobody). */
const assertAudience = async (audience: Audience) => {
  if (!audience.all && audience.plan_ids.length + audience.specialty_ids.length + audience.organization_ids.length === 0) throw invalid('audience');
  const [plans, specialties, organizations] = await Promise.all([
    audience.plan_ids.length ? repo.countPlans(audience.plan_ids) : 0,
    audience.specialty_ids.length ? repo.countSpecialties(audience.specialty_ids) : 0,
    audience.organization_ids.length ? repo.countOrganizations(audience.organization_ids) : 0,
  ]);
  if (plans !== audience.plan_ids.length) throw invalid('audience.plan_ids');
  if (specialties !== audience.specialty_ids.length) throw invalid('audience.specialty_ids');
  if (organizations !== audience.organization_ids.length) throw invalid('audience.organization_ids');
};

const assertWindow = (startsAt: Date, endsAt: Date, now: Date) => {
  if (!(endsAt > startsAt) || !(endsAt > now)) throw window_();
};

/** Bumps the version key, so every clinic re-reads its matching list within the cache time-to-live at most. */
export const bustAnnouncements = async (): Promise<void> => {
  try {
    await redis.incr(VERSION_KEY);
  } catch (err) {
    logger.warn('Announcement version bump failed', { error: (err as Error).message });
  }
};

export const list = async (activeOnly: boolean, now: Date = new Date()) => (await repo.list(activeOnly ? now : null)).map((row) => present(row, now));

export const create = async (input: AnnouncementInput, adminId: string, now: Date = new Date()) => {
  const audience = normaliseAudience(input.audience);
  assertWindow(input.starts_at, input.ends_at, now);
  await assertAudience(audience);
  const row = await repo.create({
    title: input.title, title_ar: input.title_ar, body: input.body, body_ar: input.body_ar, severity: input.severity,
    audience: audience as unknown as Prisma.InputJsonValue, roles: input.roles ?? 'everyone', starts_at: input.starts_at, ends_at: input.ends_at,
    dismissible: input.dismissible ?? true, created_by: adminId,
  });
  await bustAnnouncements();
  return present(row, now);
};

const requireRow = async (id: string) => {
  const row = await repo.findById(id);
  if (!row) throw notFound('errors.announcement_not_found');
  return row;
};

export const update = async (id: string, patch: AnnouncementPatch, now: Date = new Date()) => {
  const row = await requireRow(id);
  if (stateOf(row, now) === 'ended') throw new AppError(409, 'errors.announcement_ended', { code: 'announcement_ended' });
  const startsAt = patch.starts_at ?? row.starts_at;
  const endsAt = patch.ends_at ?? row.ends_at;
  if (patch.starts_at !== undefined || patch.ends_at !== undefined) assertWindow(startsAt, endsAt, now);
  const data: Prisma.AnnouncementUncheckedUpdateInput = {};
  for (const key of ['title', 'title_ar', 'body', 'body_ar', 'severity', 'roles', 'dismissible', 'starts_at', 'ends_at'] as const) {
    if (patch[key] !== undefined) (data as Record<string, unknown>)[key] = patch[key];
  }
  if (patch.audience !== undefined) {
    const audience = normaliseAudience(patch.audience);
    await assertAudience(audience);
    data.audience = audience as unknown as Prisma.InputJsonValue;
  }
  const updated = await repo.update(id, data);
  await bustAnnouncements();
  return present(updated, now);
};

/** *End*: the window closes now (a scheduled one is closed before it starts). Ending an ended one changes nothing. */
export const end = async (id: string, now: Date = new Date()) => {
  const row = await requireRow(id);
  if (stateOf(row, now) === 'ended') return present(row, now);
  const updated = await repo.update(id, { ends_at: now, ended_at: now, ...(row.starts_at > now ? { starts_at: now } : {}) });
  await bustAnnouncements();
  return present(updated, now);
};

// ---- the clinic ---------------------------------------------------------------------------------------------------------------

interface Cached {
  id: string;
  title: string;
  title_ar: string;
  body: string;
  body_ar: string;
  severity: AnnouncementSeverity;
  roles: AnnouncementRoles;
  dismissible: boolean;
  ends_at: string;
}

const matches = (audience: Audience, organizationId: string, facts: { plan_id: string | null; specialty_ids: string[] }) =>
  audience.all ||
  audience.organization_ids.includes(organizationId) ||
  (facts.plan_id !== null && audience.plan_ids.includes(facts.plan_id)) ||
  facts.specialty_ids.some((id) => audience.specialty_ids.includes(id));

const computeFor = async (organizationId: string, now: Date): Promise<Cached[]> => {
  const [rows, facts] = await Promise.all([repo.activeAt(now), repo.organizationFacts(organizationId)]);
  return rows
    .filter((row) => matches(audienceOf(row.audience), organizationId, facts))
    .map((row) => ({
      id: row.id, title: row.title, title_ar: row.title_ar, body: row.body, body_ar: row.body_ar, severity: row.severity, roles: row.roles,
      dismissible: row.dismissible, ends_at: row.ends_at.toISOString(),
    }));
};

/** The active announcements that match the clinic (any role), cached 60 s beside the global version. */
export const activeFor = async (organizationId: string, now: Date = new Date()): Promise<Cached[]> => {
  const key = cacheKey(organizationId, 'announcements');
  let version = '0';
  // #360: same rule as `entitlement.service.resolve` - the local profile has no Redis, so the cache is skipped rather than waited on. This call is on the
  // sign-in path (`auth.service` builds the session's announcements), which is where the missing service became a sign-in that never answered.
  if (cacheConfigured()) {
    try {
      const [v, hit] = await redis.mget(VERSION_KEY, key);
      version = v ?? '0';
      if (hit) {
        const cached = JSON.parse(hit) as { v: string; at: number; value: Cached[] };
        // A window can open or close inside the TTL, so a hit is also dropped when an entry's end has passed.
        if (cached.v === version && cached.value.every((a) => new Date(a.ends_at) > now) && now.getTime() - cached.at < CACHE_TTL_SECONDS * 1000) return cached.value;
      }
    } catch (err) {
      logger.warn('Announcement cache read failed', { error: (err as Error).message });
    }
  }
  const value = await computeFor(organizationId, now);
  if (cacheConfigured()) {
    try {
      await redis.set(key, JSON.stringify({ v: version, at: now.getTime(), value }), 'EX', CACHE_TTL_SECONDS);
    } catch (err) {
      logger.warn('Announcement cache write failed', { error: (err as Error).message });
    }
  }
  return value;
};

const roleMatches = (roles: AnnouncementRoles, reader: Reader) => roles === 'everyone' || reader.roles.includes('owner') || reader.roles.includes('admin');

/** Active, matching, undismissed announcements this reader should see. */
const visibleTo = async (reader: Reader, now: Date) => {
  const [active, dismissed] = await Promise.all([activeFor(reader.organization_id, now), repo.dismissedIds(reader.id, reader.organization_id)]);
  return active.filter((a) => roleMatches(a.roles, reader) && !dismissed.has(a.id));
};

const textOf = (a: Cached, language: Language) => ({ title: language === 'ar' ? a.title_ar : a.title, body: language === 'ar' ? a.body_ar : a.body });

const SEVERITY = { info: 'info', warning: 'warning', critical: 'danger' } as const;

/** Bell items (the alerts seam): already translated, with the id the *Dismiss* action needs. */
export const bellItems = async (reader: Reader, now: Date = new Date()) =>
  (await visibleTo(reader, now)).map((a) => ({
    kind: 'announcement' as const,
    severity: SEVERITY[a.severity],
    id: a.id,
    dismissible: a.dismissible,
    ...textOf(a, reader.language),
  }));

/** Critical announcements for the status banner (`GET /auth/status`). */
export const criticalFor = async (reader: Reader, now: Date = new Date()) =>
  (await visibleTo(reader, now)).filter((a) => a.severity === 'critical').map((a) => ({ id: a.id, ...textOf(a, reader.language), ends_at: a.ends_at }));

/** `POST /announcements/:id/dismiss`: only a dismissible announcement that reaches this reader (404 otherwise). */
export const dismiss = async (id: string, reader: Reader, now: Date = new Date()): Promise<void> => {
  const active = await activeFor(reader.organization_id, now);
  const target = active.find((a) => a.id === id && roleMatches(a.roles, reader));
  if (!target) throw notFound('errors.announcement_not_found');
  if (!target.dismissible) throw new AppError(409, 'errors.announcement_not_dismissible', { code: 'announcement_not_dismissible' });
  await repo.dismiss(id, reader.id, reader.organization_id);
};
