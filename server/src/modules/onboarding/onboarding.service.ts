import { conflict, notFound } from '../../shared/errors';
import * as auditService from '../audit/audit.service';
import * as entitlementService from '../entitlement/entitlement.service';
import { DEFAULT_SERVICES } from '../service/service.seed';
import * as repo from './onboarding.repository';

/**
 * 031 (MVP v1.26 §26 G22–G23; research R14–R15): the onboarding checklist for Owners and Admins, computed from the
 * clinic's own data (nothing is ticked by hand), and the first-appointment time the funnel reports. 049 (MVP v1.47 §5 SR1,
 * SR7): it is the *Finish setup* list of every clinic (not only sign-ups) — the steps the clinic needs before work (a provider,
 * each provider's consultation fees, the billing settings confirmed, working hours in every branch) and the recommended ones.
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

export type ItemKey =
  | 'provider' | 'consultation_fees' | 'billing' | 'hours'
  | 'profile' | 'free_follow_ups' | 'rooms' | 'services' | 'staff' | 'messaging' | 'first_patient' | 'first_appointment';

/** 049 (§5 SR5): what a required step holds back until it is done (the card says it; the API refuses only the fee and billing ones). */
export type BlockKey = 'booking' | 'visits' | 'check_in' | 'walk_in' | 'visit_invoice' | 'issue_invoice';

/** A provider the `consultation_fees` step lists, with the categories whose fee is not set (own fee and clinic default both empty). */
export interface MissingProvider {
  kind: 'provider';
  id: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  invited: boolean;
  fees: ('new_consultation' | 'follow_up')[];
}

/** A branch the `hours` step lists (no open working day). */
export interface MissingBranch {
  kind: 'branch';
  id: string;
  name: string;
  name_ar: string | null;
}

export type MissingEntry = MissingProvider | MissingBranch;

interface ItemDefinition {
  key: ItemKey;
  required: boolean;
  path: string;
  blocks: BlockKey[];
  /** The module the step belongs to: left out when the clinic is not entitled to it (§5 SR1). */
  module?: string;
}

/** In the order the card shows them — required first — each with the existing screen it links to. */
const ITEMS: ItemDefinition[] = [
  { key: 'provider', required: true, path: '/admin/users', blocks: ['booking', 'visits'] },
  { key: 'consultation_fees', required: true, path: '/admin/billing', blocks: ['check_in', 'walk_in', 'visit_invoice'], module: 'core.billing' },
  { key: 'billing', required: true, path: '/admin/billing', blocks: ['issue_invoice'], module: 'core.billing' },
  { key: 'hours', required: true, path: '/admin/branch', blocks: ['booking'] },
  { key: 'profile', required: false, path: '/admin/org', blocks: [] },
  // 052 (MVP v1.50 §5, owner decision 2026-10-28): a clinic from before v1.50 has no limit on free follow-ups until it chooses one —
  // recommended, never blocking (a new clinic starts with 1, so the step is done).
  { key: 'free_follow_ups', required: false, path: '/admin/org', blocks: [] },
  { key: 'rooms', required: false, path: '/admin/branch', blocks: [] },
  { key: 'services', required: false, path: '/admin/services', blocks: [] },
  { key: 'staff', required: false, path: '/admin/users', blocks: [] },
  { key: 'messaging', required: false, path: '/admin/communication', blocks: [] },
  { key: 'first_patient', required: false, path: '/patients/new', blocks: [] },
  { key: 'first_appointment', required: false, path: '/appointments', blocks: [] },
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

type State = NonNullable<Awaited<ReturnType<typeof repo.findState>>>;
type ProviderRow = Awaited<ReturnType<typeof repo.findProviders>>[number];
type FeeCategory = MissingProvider['fees'][number];

/**
 * 049 (§5 SR2, §12 rule 14): the categories whose fee a provider lacks — their own fee, else the clinic default; a chosen 0 counts
 * (free on purpose), only "not set" (NULL on both) is missing.
 */
export const missingFeesOf = (
  provider: Pick<ProviderRow, 'new_consultation_fee' | 'follow_up_fee'>,
  defaults: Pick<State, 'default_new_consultation_fee' | 'default_follow_up_fee'>
): FeeCategory[] => {
  const out: FeeCategory[] = [];
  if (provider.new_consultation_fee === null && defaults.default_new_consultation_fee === null) out.push('new_consultation');
  if (provider.follow_up_fee === null && defaults.default_follow_up_fee === null) out.push('follow_up');
  return out;
};

interface Facts {
  done: Record<ItemKey, boolean>;
  missing: Partial<Record<ItemKey, MissingEntry[]>>;
}

const facts = async (organization_id: string, state: State): Promise<Facts> => {
  const [providers, withoutHours, rooms, services, staff, messaging, patient, appointment] = await Promise.all([
    repo.findProviders(organization_id),
    repo.branchesWithoutHours(organization_id),
    repo.hasRoom(organization_id),
    repo.activeServices(organization_id),
    repo.staffCount(organization_id),
    repo.hasConnectedChannel(organization_id),
    repo.hasPatient(organization_id),
    state.first_appointment_at ? Promise.resolve(true) : repo.hasAppointment(organization_id),
  ]);
  const unpriced: MissingProvider[] = [];
  for (const p of providers) {
    const fees = missingFeesOf(p, state);
    if (fees.length === 0) continue;
    unpriced.push({
      kind: 'provider', id: p.id, first_name: p.first_name, last_name: p.last_name, first_name_ar: p.first_name_ar, last_name_ar: p.last_name_ar,
      invited: p.status === 'invited', fees,
    });
  }
  const branches: MissingBranch[] = withoutHours.map((b) => ({ kind: 'branch' as const, id: b.id, name: b.name, name_ar: b.name_ar }));
  return {
    done: {
      provider: providers.some((p) => p.status === 'active'),
      consultation_fees: unpriced.length === 0,
      billing: state.billing_confirmed_at !== null,
      hours: branches.length === 0,
      profile: Boolean(state.logo || state.tax_id?.trim()),
      free_follow_ups: state.free_follow_ups !== null,
      rooms,
      services: servicesReviewed(services),
      staff: staff > 1,
      messaging,
      first_patient: patient,
      first_appointment: appointment,
    },
    missing: { consultation_fees: unpriced, hours: branches },
  };
};

/**
 * `GET /api/v1/onboarding` (Organization Read). 049 (§5 SR7): `ready` once every required step is done; each step with `required`,
 * `done`, `path`, `blocks` and `missing`; the steps of a module the clinic is not entitled to are left out; `hidden` holds only
 * while ready (a required step undone later brings the card and the banner back).
 */
export const checklist = async (actor: Actor) => {
  const state = await repo.findState(actor.organization_id);
  if (!state) throw notFound('errors.not_found');
  const [{ done, missing }, entitlements] = await Promise.all([facts(actor.organization_id, state), entitlementService.resolve(actor.organization_id)]);
  const items = ITEMS.filter((item) => !item.module || entitlements.modules.includes(item.module)).map((item) => ({
    key: item.key,
    required: item.required,
    path: item.path,
    blocks: item.blocks,
    done: done[item.key],
    missing: missing[item.key] ?? [],
  }));
  const ready = items.every((item) => !item.required || item.done);
  return {
    ready,
    hidden: ready && state.onboarding_hidden_at !== null,
    signup_at: state.signup_at,
    first_appointment_at: state.first_appointment_at,
    minutes_to_first_appointment: minutesBetween(state.signup_at, state.first_appointment_at),
    items,
  };
};

/** `POST /api/v1/onboarding/hide` — only once every required item is done (409 before); recorded as an organisation update. */
export const hide = async (actor: Actor, meta: RequestMeta) => {
  const current = await checklist(actor);
  if (current.hidden) return { hidden: true };
  if (!current.ready) throw conflict('errors.onboarding_incomplete');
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
