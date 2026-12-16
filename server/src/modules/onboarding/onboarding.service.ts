import { conflict, notFound } from '../../shared/errors';
import * as auditService from '../audit/audit.service';
import * as entitlementService from '../entitlement/entitlement.service';
import { DEFAULT_SERVICES } from '../service/service.seed';
import { DENTAL_CATALOGUE, dentalDefaultPrice } from '../service/dental-catalogue.seed';
import * as repo from './onboarding.repository';

/**
 * 031 (MVP v1.26 §26 G22–G23; research R14–R15): the onboarding checklist for Owners and Admins, computed from the
 * clinic's own data (nothing is ticked by hand), and the first-appointment time the funnel reports. 049 (MVP v1.47 §5 SR1,
 * SR7): it is the *Finish setup* list of every clinic (not only sign-ups) — the steps the clinic needs before work (a provider,
 * each provider's consultation fees, the billing settings confirmed, working hours in every branch) and the recommended ones.
 * 2026-10-29 (§5 SR10, owner request): what a new branch or a new member still needs is listed too — a doctor who works in every
 * branch (required), each branch's rooms and price list, members invited and not joined, Doctor-role members not marked as
 * providers — and anything added after *Hide* that still needs setup brings the card back.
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
  | 'provider' | 'consultation_fees' | 'billing' | 'hours' | 'branch_providers'
  | 'profile' | 'follow_up_policy' | 'rooms' | 'services' | 'staff' | 'messaging' | 'first_patient' | 'first_appointment'
  // 079 (#132): a recommended step, not a required one - making it required would flip `ready` for every clinic that
  // already issues invoices, which is the owner's call and not a change to slip in with a bug fix.
  | 'accounting_book';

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

/** A branch the `hours`, `branch_providers`, `rooms` or `services` step lists (it has none yet). */
export interface MissingBranch {
  kind: 'branch';
  id: string;
  name: string;
  name_ar: string | null;
}

/**
 * SR10: a member the `staff` step lists — `invited` (has not joined yet: resend or wait) or `not_provider` (holds the Doctor role
 * without *Is provider*, so they cannot be booked).
 */
export interface MissingMember {
  kind: 'member';
  id: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  reason: 'invited' | 'not_provider';
}

export type MissingEntry = MissingProvider | MissingBranch | MissingMember;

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
  { key: 'branch_providers', required: true, path: '/admin/users', blocks: ['booking', 'visits'] },
  { key: 'profile', required: false, path: '/admin/org', blocks: [] },
  // 054 (MVP v1.54 §5, FR-007, owner decision 2026-10-30): the follow-up window, how many follow-ups it holds and their fee — chosen
  // by each owner in one card; recommended, never blocking. It replaces 052's free_follow_ups item.
  { key: 'follow_up_policy', required: false, path: '/admin/billing#follow-up-policy', blocks: [] },
  { key: 'rooms', required: false, path: '/admin/branch', blocks: [] },
  { key: 'services', required: false, path: '/admin/services', blocks: [] },
  { key: 'staff', required: false, path: '/admin/users', blocks: [] },
  { key: 'messaging', required: false, path: '/admin/communication', blocks: [] },
  { key: 'first_patient', required: false, path: '/patients/new', blocks: [] },
  { key: 'first_appointment', required: false, path: '/appointments', blocks: [] },
  // The screen that creates and activates the book; it says draft or active itself, so the checklist does not repeat it.
  { key: 'accounting_book', required: false, path: '/billing/accounting', blocks: [] },
];

// Keep the branch's original service seed authoritative when a dental catalogue
// entry happens to share its display name. Catalogue references only fill gaps.
const DEFAULT_PRICES = new Map<string, number>(DEFAULT_SERVICES.map((s) => [s.name, s.default_price]));
for (const service of DENTAL_CATALOGUE.filter((s) => s.price && !s.review)) {
  if (!DEFAULT_PRICES.has(service.name)) DEFAULT_PRICES.set(service.name, dentalDefaultPrice(service));
}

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
type MemberRow = Awaited<ReturnType<typeof repo.findMembers>>[number];
type ProviderRow = Pick<MemberRow, 'new_consultation_fee' | 'follow_up_fee'>;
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

/** SR10 (§6 rule 35): the member works in the branch — their default, an assigned one, or every branch (`branches:access_all`). */
export const worksIn = (member: Pick<MemberRow, 'branch_id' | 'branches' | 'user_roles'>, branch_id: string): boolean =>
  member.branch_id === branch_id ||
  member.branches.some((b) => b.branch_id === branch_id) ||
  member.user_roles.some((r) => r.role.role_permissions.length > 0);

/** SR10: holds the system Doctor role. */
const isDoctor = (member: Pick<MemberRow, 'user_roles'>) => member.user_roles.some((r) => r.role.is_system && r.role.slug === 'doctor');

interface Facts {
  done: Record<ItemKey, boolean>;
  missing: Partial<Record<ItemKey, MissingEntry[]>>;
  /** SR10: when each listed branch or member was added — one added after *Hide* brings the card back. */
  added: Map<string, Date>;
}

const facts = async (organization_id: string, state: State): Promise<Facts> => {
  const [members, branches, services, messaging, patient, appointment, accountingBook] = await Promise.all([
    repo.findMembers(organization_id),
    repo.findBranches(organization_id),
    repo.activeServices(organization_id),
    repo.hasConnectedChannel(organization_id),
    repo.hasPatient(organization_id),
    state.first_appointment_at ? Promise.resolve(true) : repo.hasAppointment(organization_id),
    repo.hasActivatedAccountingBook(organization_id),
  ]);
  const added = new Map<string, Date>([...members, ...branches].map((row) => [row.id, row.created_at]));
  const name = (m: MemberRow) => ({ id: m.id, first_name: m.first_name, last_name: m.last_name, first_name_ar: m.first_name_ar, last_name_ar: m.last_name_ar });

  const providers = members.filter((m) => m.is_provider);
  const unpriced: MissingProvider[] = [];
  for (const p of providers) {
    const fees = missingFeesOf(p, state);
    if (fees.length > 0) unpriced.push({ kind: 'provider', ...name(p), invited: p.status === 'invited', fees });
  }

  const branchEntry = (b: (typeof branches)[number]): MissingBranch => ({ kind: 'branch', id: b.id, name: b.name, name_ar: b.name_ar });
  const working = providers.filter((p) => p.status === 'active');
  const withoutHours = branches.filter((b) => b._count.working_hours === 0).map(branchEntry);
  // With no provider at all the `provider` step says it already — the branches are listed once there is someone to assign.
  const withoutProvider = working.length === 0 ? [] : branches.filter((b) => !working.some((p) => worksIn(p, b.id))).map(branchEntry);
  const withoutRooms = branches.filter((b) => b._count.rooms === 0).map(branchEntry);
  const withoutServices = branches.filter((b) => b._count.services === 0).map(branchEntry);

  const pending: MissingMember[] = [
    ...members.filter((m) => m.status === 'invited').map((m) => ({ kind: 'member' as const, ...name(m), reason: 'invited' as const })),
    ...members.filter((m) => !m.is_provider && isDoctor(m)).map((m) => ({ kind: 'member' as const, ...name(m), reason: 'not_provider' as const })),
  ];

  return {
    done: {
      provider: working.length > 0,
      consultation_fees: unpriced.length === 0,
      billing: state.billing_confirmed_at !== null,
      hours: withoutHours.length === 0,
      branch_providers: withoutProvider.length === 0,
      profile: Boolean(state.logo || state.tax_id?.trim()),
      follow_up_policy: state.follow_up_policy_confirmed_at !== null,
      rooms: branches.length > 0 && withoutRooms.length === 0,
      services: servicesReviewed(services) && withoutServices.length === 0,
      staff: members.length > 1 && pending.length === 0,
      messaging,
      first_patient: patient,
      first_appointment: appointment,
      accounting_book: accountingBook,
    },
    missing: {
      consultation_fees: unpriced, hours: withoutHours, branch_providers: withoutProvider, rooms: withoutRooms, services: withoutServices, staff: pending,
    },
    added,
  };
};

/**
 * `GET /api/v1/onboarding` (Organization Read). 049 (§5 SR7): `ready` once every required step is done; each step with `required`,
 * `done`, `path`, `blocks` and `missing`; the steps of a module the clinic is not entitled to are left out; `hidden` holds only
 * while ready (a required step undone later brings the card and the banner back) — SR10: and while nothing added after *Hide* (a
 * branch, a member) is still listed by a step, recommended ones too (the card comes back; the banner stays for required steps).
 */
export const checklist = async (actor: Actor) => {
  const state = await repo.findState(actor.organization_id);
  if (!state) throw notFound('errors.not_found');
  const [{ done, missing, added }, entitlements] = await Promise.all([facts(actor.organization_id, state), entitlementService.resolve(actor.organization_id)]);
  const items = ITEMS.filter((item) => !item.module || entitlements.modules.includes(item.module)).map((item) => ({
    key: item.key,
    required: item.required,
    path: item.path,
    blocks: item.blocks,
    done: done[item.key],
    missing: missing[item.key] ?? [],
  }));
  const ready = items.every((item) => !item.required || item.done);
  const hiddenAt = state.onboarding_hidden_at;
  const addedSinceHidden = hiddenAt !== null && items.some((item) => !item.done && item.missing.some((m) => (added.get(m.id) ?? hiddenAt) > hiddenAt));
  return {
    ready,
    hidden: ready && hiddenAt !== null && !addedSinceHidden,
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
