import prisma from '../../config/db';

/**
 * 031 (MVP v1.26 §26 G22–G23; research R14–R15): the onboarding checklist's facts — each a cheap existence check on the
 * organisation's own rows (row-level security keeps every query inside it as well).
 */
export const findState = (organization_id: string) =>
  prisma.organization.findUnique({
    where: { id: organization_id },
    select: { id: true, created_at: true, logo: true, tax_id: true, signup_at: true, first_appointment_at: true, onboarding_hidden_at: true },
  });

const exists = async (count: Promise<number>) => (await count) > 0;

export const hasWorkingHours = (organization_id: string) => exists(prisma.workingHours.count({ where: { organization_id, is_open: true }, take: 1 }));

export const hasRoom = (organization_id: string) => exists(prisma.room.count({ where: { organization_id, status: 'active' }, take: 1 }));

/** Active services with their names and prices — the service step compares them with the seeded defaults. */
export const activeServices = (organization_id: string) =>
  prisma.service.findMany({ where: { organization_id, status: 'active' }, select: { name: true, default_price: true }, take: 500 });

/** Another member besides the first one: active, or invited and not yet joined. */
export const staffCount = (organization_id: string) => prisma.user.count({ where: { organization_id, status: { in: ['active', 'invited'] } } });

/** PUT /billing-settings is recorded by its own service as a `billing_settings` update — the trail of a save. */
export const billingSaved = (organization_id: string) => exists(prisma.auditLog.count({ where: { organization_id, entity_type: 'billing_settings' }, take: 1 }));

export const hasConnectedChannel = (organization_id: string) => exists(prisma.tenantChannelSetting.count({ where: { organization_id, status: 'connected' }, take: 1 }));

export const hasPatient = (organization_id: string) => exists(prisma.patient.count({ where: { organization_id }, take: 1 }));

export const hasAppointment = (organization_id: string) => exists(prisma.appointment.count({ where: { organization_id }, take: 1 }));

export const setHidden = (organization_id: string, at: Date) => prisma.organization.update({ where: { id: organization_id }, data: { onboarding_hidden_at: at }, select: { onboarding_hidden_at: true } });

/** G23: once — a later booking never moves it (`WHERE first_appointment_at IS NULL`). */
export const markFirstAppointment = (organization_id: string, at: Date) =>
  prisma.organization.updateMany({ where: { id: organization_id, first_appointment_at: null }, data: { first_appointment_at: at } });
