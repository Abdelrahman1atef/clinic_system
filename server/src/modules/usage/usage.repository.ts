// 028: cross-organisation by design — the audited bypass client (tests/architecture/bypass-usage.test.ts).
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

/**
 * 027 (data-model.md *TenantUsageDaily*, MVP v1.22 §25 P29): the counts behind one organisation's daily usage row —
 * one query per metric family. Counts only: nothing here reads a patient's data, only how many there are.
 */
export interface UsageMetrics {
  users: number;
  active_users: number;
  providers: number;
  branches: number;
  patients: number;
  appointments: number;
  messages_whatsapp: number;
  messages_sms: number;
  messages_email: number;
  documents: number;
  storage_bytes: bigint;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** `date` is a UTC calendar day; activity metrics cover that day, snapshot metrics describe the state when computed. */
export const compute = async (organization_id: string, date: Date): Promise<UsageMetrics> => {
  const dayStart = date;
  const dayEnd = new Date(date.getTime() + DAY_MS);
  const activeSince = new Date(dayEnd.getTime() - 30 * DAY_MS);
  const inOrg = { branch: { organization_id } };

  const [users, activeUsers, providers, branches, patients, appointments, whatsapp, sms, email, documents, storage, logo, avatars, photos] = await Promise.all([
    bypassPrisma.user.count({ where: { organization_id, status: 'active' } }),
    bypassPrisma.user.count({ where: { organization_id, status: 'active', last_login_at: { gte: activeSince, lt: dayEnd } } }),
    bypassPrisma.user.count({ where: { organization_id, status: 'active', is_provider: true } }),
    bypassPrisma.branch.count({ where: { organization_id, status: 'active' } }),
    bypassPrisma.patient.count({ where: { ...inOrg, status: 'active' } }),
    bypassPrisma.appointment.count({ where: { ...inOrg, date: dayStart, status: { not: 'cancelled' } } }),
    bypassPrisma.message.count({ where: { ...inOrg, channel: 'whatsapp', created_at: { gte: dayStart, lt: dayEnd } } }),
    bypassPrisma.message.count({ where: { ...inOrg, channel: 'sms', created_at: { gte: dayStart, lt: dayEnd } } }),
    bypassPrisma.message.count({ where: { ...inOrg, channel: 'email', created_at: { gte: dayStart, lt: dayEnd } } }),
    bypassPrisma.document.count({ where: { ...inOrg, archived_at: null } }),
    bypassPrisma.document.aggregate({ where: inOrg, _sum: { file_size: true } }),
    // 028 (P35): images count in the plan's storage too — the logo, staff photos and patient photos.
    bypassPrisma.organization.findUnique({ where: { id: organization_id }, select: { logo_bytes: true } }),
    bypassPrisma.user.aggregate({ where: { organization_id }, _sum: { avatar_bytes: true } }),
    bypassPrisma.patient.aggregate({ where: inOrg, _sum: { photo_bytes: true } }),
  ]);

  return {
    users,
    active_users: activeUsers,
    providers,
    branches,
    patients,
    appointments,
    messages_whatsapp: whatsapp,
    messages_sms: sms,
    messages_email: email,
    documents,
    storage_bytes: BigInt(storage._sum.file_size ?? 0) + BigInt(logo?.logo_bytes ?? 0) + BigInt(avatars._sum.avatar_bytes ?? 0) + BigInt(photos._sum.photo_bytes ?? 0),
  };
};

/** One row per organisation per day: a rerun replaces the figures (idempotent). */
export const upsert = (organization_id: string, date: Date, metrics: UsageMetrics) =>
  bypassPrisma.tenantUsageDaily.upsert({
    where: { organization_id_date: { organization_id, date } },
    update: { ...metrics, computed_at: new Date() },
    create: { organization_id, date, ...metrics },
  });

/** Every organisation but a deleted one — a cancelled clinic's usage keeps being recorded (P14); 034: deleted clinics stop. */
export const organizationsForJob = () =>
  bypassPrisma.organization.findMany({ where: { status: { not: 'deleted' } }, select: { id: true, created_at: true }, orderBy: { created_at: 'asc' } });

export const datesWithRows = async (organization_id: string, from: Date, to: Date): Promise<Set<number>> =>
  new Set((await bypassPrisma.tenantUsageDaily.findMany({ where: { organization_id, date: { gte: from, lte: to } }, select: { date: true } })).map((r) => r.date.getTime()));

export const findRange = (organization_id: string, from: Date, to: Date) =>
  bypassPrisma.tenantUsageDaily.findMany({ where: { organization_id, date: { gte: from, lte: to } }, orderBy: { date: 'asc' } });

export const findLatest = (organization_id: string) => bypassPrisma.tenantUsageDaily.findFirst({ where: { organization_id }, orderBy: { date: 'desc' } });
