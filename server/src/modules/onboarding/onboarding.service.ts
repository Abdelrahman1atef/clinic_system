import { conflict, notFound } from '../../shared/errors';
import * as auditService from '../audit/audit.service';
import { DEFAULT_SERVICES } from '../service/service.seed';
import * as repo from './onboarding.repository';

/**
 * 031 (MVP v1.26 §26 G22–G23; research R14–R15): the onboarding checklist for Owners and Admins, computed from the
 * clinic's own data (nothing is ticked by hand), and the first-appointment time the funnel reports.
 */
export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

export type ItemKey = 'profile' | 'hours' | 'rooms' | 'services' | 'staff' | 'billing' | 'messaging' | 'first_patient' | 'first_appointment';

/** In the order the card shows them, each with the existing screen it links to. */
const ITEMS: { key: ItemKey; required: boolean; path: string }[] = [
  { key: 'profile', required: true, path: '/admin/org' },
  { key: 'hours', required: true, path: '/admin/branch' },
  { key: 'rooms', required: true, path: '/admin/branch' },
  { key: 'services', required: true, path: '/admin/services' },
  { key: 'staff', required: true, path: '/admin/users' },
  { key: 'billing', required: true, path: '/admin/billing' },
  { key: 'messaging', required: false, path: '/admin/communication' },
  { key: 'first_patient', required: true, path: '/patients/new' },
  { key: 'first_appointment', required: true, path: '/appointments' },
];

const DEFAULT_PRICES = new Map(DEFAULT_SERVICES.map((s) => [s.name, s.default_price]));

/**
 * Every clinic starts with the default price list (seeded at provisioning, placeholder prices), so "has a service" would
 * be ticked before anyone looked at it: the step is done once one active service is the clinic's own — added, renamed or
 * priced differently from the default.
 */
export const servicesReviewed = (services: { name: string; default_price: unknown }[]) =>
  services.some((s) => {
    const seeded = DEFAULT_PRICES.get(s.name);
    return seeded === undefined || Number(s.default_price) !== seeded;
  });

const minutesBetween = (from: Date | null, to: Date | null) => (from && to ? Math.max(0, Math.round((to.getTime() - from.getTime()) / 60000)) : null);

const facts = async (organization_id: string, state: NonNullable<Awaited<ReturnType<typeof repo.findState>>>): Promise<Record<ItemKey, boolean>> => {
  const [hours, rooms, services, staff, billing, messaging, patient, appointment] = await Promise.all([
    repo.hasWorkingHours(organization_id),
    repo.hasRoom(organization_id),
    repo.activeServices(organization_id),
    repo.staffCount(organization_id),
    repo.billingSaved(organization_id),
    repo.hasConnectedChannel(organization_id),
    repo.hasPatient(organization_id),
    state.first_appointment_at ? Promise.resolve(true) : repo.hasAppointment(organization_id),
  ]);
  return {
    profile: Boolean(state.logo || state.tax_id?.trim()),
    hours,
    rooms,
    services: servicesReviewed(services),
    staff: staff > 1,
    billing,
    messaging,
    first_patient: patient,
    first_appointment: appointment,
  };
};

/** `GET /api/v1/onboarding` (Organization Read). */
export const checklist = async (actor: Actor) => {
  const state = await repo.findState(actor.organization_id);
  if (!state) throw notFound('errors.not_found');
  const done = await facts(actor.organization_id, state);
  return {
    hidden: state.onboarding_hidden_at !== null,
    signup_at: state.signup_at,
    first_appointment_at: state.first_appointment_at,
    minutes_to_first_appointment: minutesBetween(state.signup_at, state.first_appointment_at),
    items: ITEMS.map((item) => ({ ...item, done: done[item.key] })),
  };
};

/** `POST /api/v1/onboarding/hide` — only once every required item is done (409 before); recorded as an organisation update. */
export const hide = async (actor: Actor, meta: RequestMeta) => {
  const current = await checklist(actor);
  if (current.hidden) return { hidden: true };
  if (current.items.some((item) => item.required && !item.done)) throw conflict('errors.onboarding_incomplete');
  const { onboarding_hidden_at } = await repo.setHidden(actor.organization_id, new Date());
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'organization',
    entity_id: actor.organization_id,
    description: 'onboarding_hidden',
    changes: { onboarding_hidden_at: { before: null, after: onboarding_hidden_at?.toISOString() ?? null } },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return { hidden: true };
};

/** G23: the first appointment booked in the clinic (called by `appointment.service` after a booking commits). */
export const markFirstAppointment = (organization_id: string, at: Date = new Date()) => repo.markFirstAppointment(organization_id, at);
