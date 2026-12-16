import prisma from '../../config/db';

/**
 * 031 (MVP v1.26 §26 G22–G23; research R14–R15): the onboarding checklist's facts — each a cheap existence check on the
 * organisation's own rows (row-level security keeps every query inside it as well). 049 (MVP v1.47 §5 SR1): the *Finish setup*
 * list's required steps read the providers and their fees, the clinic's default fees, the billing settings' confirmation and the
 * branches without working hours; SR10 adds what each branch and each member still needs.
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
      // 054 (MVP v1.54 §5): the first save of the Follow-up policy card.
      follow_up_policy_confirmed_at: true,
    },
  });

const exists = async (count: Promise<number>) => (await count) > 0;

/**
 * 049 (§5 SR1, SR10): every active branch with what it has — open working days (none = no booking, §8 rule 1), active rooms and
 * active services (a branch has its own price list, §12) — and when it was added (one added after *Hide* brings the card back).
 */
export const findBranches = (organization_id: string) =>
  prisma.branch.findMany({
    where: { organization_id, status: 'active' },
    select: {
      id: true, name: true, name_ar: true, created_at: true,
      _count: { select: { working_hours: { where: { is_open: true } }, rooms: { where: { status: 'active' } }, services: { where: { status: 'active' } } } },
    },
    orderBy: [{ is_main: 'desc' }, { name: 'asc' }, { id: 'asc' }],
  });

/** Active services with their names and prices — the service step compares them with the seeded defaults. */
export const activeServices = (organization_id: string) =>
  prisma.service.findMany({ where: { organization_id, status: 'active' }, select: { name: true, default_price: true }, take: 500 });

/**
 * 049 (§5 SR1, SR10): the members — active, or invited and not joined yet — with what the list checks: *Is provider* and their own
 * fees (NULL = the default), the branches they work in (default, assigned, or every one through `branches:access_all`, §6 rule
 * 35), their roles, and when they were added.
 */
export const findMembers = (organization_id: string) =>
  prisma.user.findMany({
    where: { organization_id, status: { in: ['active', 'invited'] } },
    select: {
      id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, status: true, created_at: true,
      is_provider: true, new_consultation_fee: true, follow_up_fee: true, branch_id: true,
      branches: { select: { branch_id: true } },
      user_roles: {
        select: {
          role: {
            select: {
              slug: true, is_system: true,
              role_permissions: { where: { permission: { resource: 'branches', action: 'access_all' } }, select: { permission_id: true }, take: 1 },
            },
          },
        },
      },
    },
    orderBy: [{ first_name: 'asc' }, { id: 'asc' }],
  });

export const hasConnectedChannel = (organization_id: string) => exists(prisma.tenantChannelSetting.count({ where: { organization_id, status: 'connected' }, take: 1 }));

export const hasPatient = (organization_id: string) => exists(prisma.patient.count({ where: { organization_id }, take: 1 }));

export const hasAppointment = (organization_id: string) => exists(prisma.appointment.count({ where: { organization_id }, take: 1 }));

/**
 * 079 (#132): the accounting step is done when the book is activated, not when it exists - a book in draft still refuses
 * every invoice, payroll and report with accounting.book_not_activated.
 */
export const hasActivatedAccountingBook = (organization_id: string) =>
  exists(prisma.accountingBook.count({ where: { organization_id, activated_at: { not: null } }, take: 1 }));

export const setHidden = (organization_id: string, at: Date) => prisma.organization.update({ where: { id: organization_id }, data: { onboarding_hidden_at: at }, select: { onboarding_hidden_at: true } });

/** G23: once — a later booking never moves it (`WHERE first_appointment_at IS NULL`). */
export const markFirstAppointment = (organization_id: string, at: Date) =>
  prisma.organization.updateMany({ where: { id: organization_id, first_appointment_at: null }, data: { first_appointment_at: at } });
