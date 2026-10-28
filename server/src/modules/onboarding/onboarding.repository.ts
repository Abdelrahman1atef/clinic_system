import prisma from '../../config/db';

/**
 * 031 (MVP v1.26 §26 G22–G23; research R14–R15): the onboarding checklist's facts — each a cheap existence check on the
 * organisation's own rows (row-level security keeps every query inside it as well). 049 (MVP v1.47 §5 SR1): the *Finish setup*
 * list's required steps read the providers and their fees, the clinic's default fees, the billing settings' confirmation and the
 * branches without working hours.
 */
export const findState = (organization_id: string) =>
  prisma.organization.findUnique({
    where: { id: organization_id },
    select: {
      id: true, created_at: true, logo: true, tax_id: true, signup_at: true, first_appointment_at: true, onboarding_hidden_at: true,
      // 049 (§5 SR2–SR3): NULL = not chosen / not confirmed.
      default_new_consultation_fee: true, default_follow_up_fee: true, billing_confirmed_at: true,
      // 052 (MVP v1.50 §5): NULL = the free follow-ups were never chosen (a clinic from before v1.50 — no limit).
      free_follow_ups: true,
    },
  });

const exists = async (count: Promise<number>) => (await count) > 0;

/** 049 (§5 SR1): the active branches with no open working day — booking there is impossible (§8 rule 1). */
export const branchesWithoutHours = (organization_id: string) =>
  prisma.branch.findMany({
    where: { organization_id, status: 'active', working_hours: { none: { is_open: true } } },
    select: { id: true, name: true, name_ar: true },
    orderBy: [{ is_main: 'desc' }, { name: 'asc' }, { id: 'asc' }],
  });

export const hasRoom = (organization_id: string) => exists(prisma.room.count({ where: { organization_id, status: 'active' }, take: 1 }));

/** Active services with their names and prices — the service step compares them with the seeded defaults. */
export const activeServices = (organization_id: string) =>
  prisma.service.findMany({ where: { organization_id, status: 'active' }, select: { name: true, default_price: true }, take: 500 });

/** Another member besides the first one: active, or invited and not yet joined. */
export const staffCount = (organization_id: string) => prisma.user.count({ where: { organization_id, status: { in: ['active', 'invited'] } } });

/** 049 (§5 SR1): who treats patients — active or invited members with *Is provider* — and their own fees (NULL = the default). */
export const findProviders = (organization_id: string) =>
  prisma.user.findMany({
    where: { organization_id, is_provider: true, status: { in: ['active', 'invited'] } },
    select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, status: true, new_consultation_fee: true, follow_up_fee: true },
    orderBy: [{ first_name: 'asc' }, { id: 'asc' }],
  });

export const hasConnectedChannel = (organization_id: string) => exists(prisma.tenantChannelSetting.count({ where: { organization_id, status: 'connected' }, take: 1 }));

export const hasPatient = (organization_id: string) => exists(prisma.patient.count({ where: { organization_id }, take: 1 }));

export const hasAppointment = (organization_id: string) => exists(prisma.appointment.count({ where: { organization_id }, take: 1 }));

export const setHidden = (organization_id: string, at: Date) => prisma.organization.update({ where: { id: organization_id }, data: { onboarding_hidden_at: at }, select: { onboarding_hidden_at: true } });

/** G23: once — a later booking never moves it (`WHERE first_appointment_at IS NULL`). */
export const markFirstAppointment = (organization_id: string, at: Date) =>
  prisma.organization.updateMany({ where: { id: organization_id, first_appointment_at: null }, data: { first_appointment_at: at } });
