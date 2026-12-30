import type { LucideIcon } from 'lucide-react';
import {
  Banknote, BookMarked, Building2, CalendarCheck, CalendarDays, ChartColumn, ClipboardList, Coins, CreditCard, Download, Archive, FileCheck2, FileLock2, FileText, Globe, Filter, Gauge, HandCoins, History, Layers, LifeBuoy, Landmark, LayoutDashboard, ListOrdered, Megaphone, MessageSquareText, MessagesSquare, Receipt, Scale, Settings, ShieldCheck, Stethoscope, Umbrella, Undo2, UserCog, Users, Wallet,
} from 'lucide-react';

export const CLINICAL_CONTENT_PERMISSIONS = ['clinical_catalog:read', 'text_suggestions:write', 'services:read', 'services:write', 'drug_catalog:read', 'drug_catalog:write', 'visit_documents:wording'];

export interface NavItem {
  to: string;
  labelKey: string;
  icon: LucideIcon;
  end?: boolean;
  /** Any of these `resource:action` grants shows the item; omitted = always visible (spec §20). */
  permissions?: string[];
  /**
   * T139: the module this page belongs to, when the clinic's Owner can switch it off. The sidebar hides the entry when the module is not entitled,
   * and `RequireFeature` on the route says so plainly if someone types the address. Both read the session's resolved features - the server's own
   * answer - so the entry and the screen cannot disagree; the API's 403 stays the enforcement either way.
   */
  feature?: string;
  /** 023: the grant must be held with full scope — own-records / summary holders (a doctor's Messages Read) do not see the item. */
  fullScope?: boolean;
  /**
   * 050 (MVP v1.48 §12 rule 37): the item is for holders **below** full scope only — *My collections* for a Payments Read (a)
   * holder; a full holder reaches anyone's collections from the cash summary instead.
   */
  narrowScope?: boolean;
  /** Reception walk: the item also shows as current on these paths (and below them) — the workspace tabs. */
  activeFor?: string[];
  /**
   * #138, the owner's shape: `daily` is what a working day touches and belongs in the sidebar's first tier, `occasional` is what is
   * needed monthly or at setup and sits behind one control. Nothing is removed either way - both tiers are one click apart - and the
   * grants are unchanged, so this is order and grouping only.
   */
  tier?: 'daily' | 'occasional';
}

export interface NavSection {
  labelKey: string;
  items: NavItem[];
}

/** Sidebar navigation. Later modules append items here; the Sidebar renders what the user may use. */
export const NAV_SECTIONS: NavSection[] = [
  {
    labelKey: 'nav.main',
    items: [
      // Reception walk (owner request 2026-10-19): Dashboard, Appointments, Waitlist, Follow-ups and Visits are one place —
      // the dashboard entry, with the others as tabs across its top (WORKSPACE_TABS, layout/WorkspaceTabs.tsx).
      { to: '/dashboard', labelKey: 'common.dashboard', icon: LayoutDashboard, end: true, activeFor: ['/appointments', '/today', '/waitlist', '/follow-ups', '/encounters'] },
      // 025 (MVP v1.20 §15, FR-040): the reports, right after the dashboard — Reports Read (Owner, Admin, Doctor, Accountant).
      { to: '/reports', labelKey: 'nav.reports', icon: ChartColumn, permissions: ['reports:read'], tier: 'occasional' },
      { to: '/patients', labelKey: 'common.patients', icon: Users, permissions: ['patients:read'] },
      // 023 US3 (contracts/ui.md *Navigation*): the branch's message log — Messages Read at full scope (Owner, Admin,
      // Receptionist); a doctor's summary scope reads only their own patients' history in the patient hub.
      { to: '/messages', labelKey: 'nav.messages', icon: MessageSquareText, permissions: ['messages:read'], fullScope: true },
      { to: '/staff-chat', labelKey: 'staffChat.title', icon: MessagesSquare, permissions: ['staff_chat:read'] },
      { to: '/treatment-plans', labelKey: 'nav.treatment_plans', icon: ClipboardList, permissions: ['treatment_plans:read'] },
      { to: '/admin/clinical-content', labelKey: 'nav.manage_clinical_options', icon: BookMarked, permissions: CLINICAL_CONTENT_PERMISSIONS, tier: 'occasional' },
    ],
  },
  {
    // 022 (billing): the bills and the money taken at the desk - what is issued, what is paid and what is handed over.
    // 050 (MVP v1.48, owner decisions 2026-10-28): the Receptionist sees two - *Invoices* and *My collections*; Owner, Admin and
    // Accountant keep their five; a doctor keeps Invoices, Receivables and Provider income (their own).
    // Owner request 2026-12-25: the one long billing column (19 rows, the accounting book included) is cut into four sections - the
    // desk's bills here, the cash and the month-end money in `nav.cash`, the accounting book in `nav.accounting`, and inventory and
    // purchasing in `nav.stock` of its own. Nothing is removed, no grant changes, and every row keeps its label, icon and flags.
    labelKey: 'nav.billing',
    items: [
      // 022 US2: the invoice list — Invoices Read (a doctor sees their own visits' invoices).
      { to: '/billing/invoices', labelKey: 'nav.invoices', icon: Receipt, permissions: ['invoices:read'] },
      // 050 (§12 rule 37): what I recorded today and the hand-over slip — Payments Read below full scope (the Receptionist's (a)).
      { to: '/billing/collections', labelKey: 'nav.my_collections', icon: HandCoins, permissions: ['payments:read'], narrowScope: true },
      // 022 US3: the payments — Payments Read at full scope (Owner, Admin, Accountant; 050: not the Receptionist's (a)).
      { to: '/billing/payments', labelKey: 'nav.payments', icon: Banknote, permissions: ['payments:read'], fullScope: true },
      // 058: the additional costs waiting for the financial approval - Additional Costs Approve (Owner, Accountant; Admin when granted).
      { to: '/billing/approvals', labelKey: 'nav.pending_approvals', icon: ShieldCheck, permissions: ['additional_costs:approve'], tier: 'occasional' },
      // v1.63.8 (§12 rule 44): the return requests waiting for a credit note - Invoices Update (Owner, Admin, Accountant).
      { to: '/billing/returns', labelKey: 'nav.return_requests', icon: Undo2, permissions: ['invoices:update'], tier: 'occasional' },
    ],
  },
  {
    // Owner request 2026-12-25: the cash drawer and the money that settles over a month, out of the bills column. #138 already holds
    // the month-end rows (receivables, the patient advances, provider income) below the line, so this is what is opened at the close
    // rather than during the day - the two cash screens are the exception, and the tier order keeps them in the working day.
    labelKey: 'nav.cash',
    items: [
      { to: '/billing/accounting/advances', feature: 'core.accounting', labelKey: 'accounting.advances.title', icon: Wallet, permissions: ['payments:read'] },
      { to: '/billing/accounting/payers', feature: 'core.accounting', labelKey: 'accounting.payer_review.title', icon: FileText, permissions: ['invoices:read'], tier: 'occasional' },
      // 022 US8: what the insurance companies owe — 050: Income Read (never the Receptionist).
      { to: '/billing/receivables', labelKey: 'nav.receivables', icon: Landmark, permissions: ['income:read'] },
      // 022 US9: the day's cash — Payments Read at full scope (050).
      { to: '/billing/cash-summary', labelKey: 'nav.cash_summary', icon: Coins, permissions: ['payments:read'], fullScope: true },
      // v1.63.13 (§12 rule 47): the cash counts - Cash Counts Read at full scope (Owner, Admin, Accountant); a Doctor / Assistant / Receptionist reads their own on *My collections*.
      { to: '/billing/cash-counts', labelKey: 'nav.cash_counts', icon: Scale, permissions: ['cash_counts:read'], fullScope: true },
      // 022 US10: provider income — 050: Income Read (a doctor reads their own, the accounts desk anyone's; never the Receptionist).
      { to: '/billing/income', labelKey: 'nav.provider_income', icon: Wallet, permissions: ['income:read'] },
    ],
  },
  {
    // Owner request 2026-12-25: the accounting book - the setup, the posting review, the allocations, the operations and the close -
    // kept apart from the day's bills. Accounting Read is an Owner grant (config/permissions.ts), so the heading appears only for the
    // viewer who can open something in it: an accountant reads inventory and the bills, and never this.
    labelKey: 'nav.accounting',
    items: [
      { to: '/billing/accounting', feature: 'core.accounting', labelKey: 'accounting.title', icon: BookMarked, permissions: ['accounting:setup'], tier: 'occasional' },
      { to: '/billing/accounting/review', feature: 'core.accounting', labelKey: 'accounting.events.title', icon: FileCheck2, permissions: ['accounting:read'], tier: 'occasional' },
      { to: '/billing/accounting/allocations', feature: 'core.accounting', labelKey: 'accounting.allocations.title', icon: Scale, permissions: ['accounting:read'], tier: 'occasional' },
      { to: '/billing/accounting/payroll', feature: 'core.accounting', labelKey: 'accounting.payroll.title', icon: Wallet, permissions: ['accounting_payroll:read'], tier: 'occasional' },
      { to: '/billing/accounting/operations', feature: 'core.accounting', labelKey: 'accounting.operations.title', icon: Layers, permissions: ['accounting:read'], tier: 'occasional' },
      { to: '/billing/accounting/reports', feature: 'core.accounting', labelKey: 'accounting.reports_workspace.title', icon: ChartColumn, permissions: ['accounting:read'], tier: 'occasional' },
      // 079 (#136): the queue the monthly close counts - it had an API and no screen, so the count could not be cleared in the app.
      { to: '/billing/accounting/cost-allocations', feature: 'core.accounting', labelKey: 'accounting.cost_allocations.title', icon: Scale, permissions: ['accounting:read'], tier: 'occasional' },
    ],
  },
  {
    // Owner request 2026-12-25: inventory and purchasing out of accounting, in a section of its own, so the stock is not read as a
    // bookkeeping screen and an owner looking for it knows where it lives. One row today - the page carries the on-hand stock, the
    // movements, the suppliers and their bills; a second row (suppliers, purchase orders) joins it here without touching the book.
    labelKey: 'nav.stock',
    items: [
      // Owner ruling of 2026-12-23: the accountant reads inventory and purchasing - either capability's read opens it, and
      // the page itself has no write on it.
      { to: '/billing/accounting/inventory', feature: 'core.inventory', labelKey: 'accounting.inventory.title', icon: Layers, permissions: ['inventory:read', 'procurement:read'], tier: 'occasional' },
      // 079 WP-18: the second row the section was cut for - the requests, the quotes and the orders, which had an API since #737
      // and no way in. Purchasing Read opens it; starting a request or approving a revision asks for procurement:prepare inside.
      { to: '/billing/purchasing', feature: 'core.procurement', labelKey: 'procurement.title', icon: ClipboardList, permissions: ['procurement:read'], tier: 'occasional' },
    ],
  },
  {
    // 024 (contracts/ui.md *Navigation*): patient segments and the campaigns sent from them — Segmentation Read (Owner, Admin).
    labelKey: 'nav.marketing',
    items: [
      { to: '/marketing/segments', feature: 'core.segmentation', labelKey: 'nav.segments', icon: Filter, permissions: ['segmentation:read'], tier: 'occasional' },
      { to: '/marketing/campaigns', feature: 'core.segmentation', labelKey: 'nav.campaigns', icon: Megaphone, permissions: ['segmentation:read'], tier: 'occasional' },
    ],
  },
  {
    labelKey: 'nav.administration',
    items: [
      { to: '/admin/users', labelKey: 'common.users_management', icon: UserCog, permissions: ['users:read'], tier: 'occasional' },
      { to: '/admin/roles', labelKey: 'common.roles_management', icon: ShieldCheck, permissions: ['roles:read'], tier: 'occasional' },
      { to: '/admin/org', labelKey: 'common.settings', icon: Settings, permissions: ['organization:read'], tier: 'occasional' },
      // T139: the clinic's own switches, beside the settings hub an owner already opens.
      { to: '/admin/modules', labelKey: 'nav.modules', icon: Settings, permissions: ['organization:read'], tier: 'occasional' },
      { to: '/admin/staff-chat', labelKey: 'staffChat.settings', icon: MessagesSquare, permissions: ['staff_chat:manage'], tier: 'occasional' },
      { to: '/admin/branch', labelKey: 'common.branch_settings', icon: Building2, permissions: ['branches:write'], tier: 'occasional' },
      // 021 US19 (MVP v1.16 §20): the list is maintained by Owner, Admin and Accountant; everyone else only picks from it.
      { to: '/admin/insurance-companies', labelKey: 'nav.insurance_companies', icon: Umbrella, permissions: ['insurance_companies:write'], tier: 'occasional' },
      // 022 US1 (contracts/ui.md *Sidebar*): the price list and the billing settings — Services Write (Owner, Admin) edits
      // them; the front desk (Invoices Create) reads the price list (spec US1 scenario 4). Doctors use the procedure dialog.
      { to: '/admin/billing', labelKey: 'nav.billing_settings', icon: Receipt, permissions: ['billing_settings:write'], tier: 'occasional' },
      // 023 US4 (contracts/ui.md *Navigation*): message templates and automatic messages — Message Templates Write (Owner, Admin).
      { to: '/admin/communication', labelKey: 'nav.communication', icon: MessagesSquare, permissions: ['message_templates:write'], tier: 'occasional' },
      // 040 (MVP v1.36 §3 S7): the clinic's text suggestions for long text fields — Text Suggestions Write (Owner, Admin).
      // 053 (MVP v1.51 §28 RX13): the clinic's drug list for prescriptions — Drug Catalog Write (Owner, Admin).
      // 053 phase 1b (MVP v1.51 §28 RX18): the clinic's prescription sets — Drug Catalog Write (Owner, Admin).
      // v1.63.14 (MVP §29 VD7): the wording of the medical report and the review notice - Visit Documents Wording (Owner, Admin).
      // 028 (FR-022): the plan, its modules and limits — Plan Read (Owner, Admin).
      { to: '/admin/plan', labelKey: 'nav.plan_usage', icon: Gauge, permissions: ['plan:read'], tier: 'occasional' },
      // 032 (MVP v1.27 §25 part 3): the subscription — plan, payment, card and invoices — Subscription Read (Owner).
      { to: '/admin/subscription', labelKey: 'nav.subscription', icon: CreditCard, permissions: ['subscription:read'], tier: 'occasional' },
      // 028 US8 (§25 P46, P51): who from the platform may help, and the sessions so far - Support Access Read (Owner).
      { to: '/admin/support-access', labelKey: 'nav.support_access', icon: LifeBuoy, permissions: ['support_access:read'], tier: 'occasional' },
      // 034 (MVP v1.30 §25 part 4): the clinic's data (export, deletion — Owner), patients' data requests (Owner, Admin) and the
      // clinic's address and custom domains (Owner changes, Admin reads).
      { to: '/admin/clinic-data', labelKey: 'nav.clinic_data', icon: Archive, permissions: ['tenant_data:export'], tier: 'occasional' },
      { to: '/admin/data-requests', labelKey: 'nav.data_requests', icon: FileLock2, permissions: ['data_requests:read'], tier: 'occasional' },
      { to: '/admin/address', labelKey: 'nav.address_domains', icon: Globe, permissions: ['domains:read'], tier: 'occasional' },
      // 063 (MVP v1.63 §12 rule 43): the clinic's ZATCA e-invoicing - E-invoicing Read (Owner, Admin, Accountant).
      { to: '/admin/einvoicing', labelKey: 'nav.einvoicing', icon: FileCheck2, permissions: ['einvoicing:read'], tier: 'occasional' },
      { to: '/admin/audit-logs', labelKey: 'common.audit_log', icon: History, permissions: ['audit_logs:read'], tier: 'occasional' },
      // 021 US14 (clinical_exchange): cohort export — Owner/Admin only.
      { to: '/admin/clinical-export', labelKey: 'nav.clinical_export', icon: Download, permissions: ['clinical_data:export_cohort'], tier: 'occasional' },
    ],
  },
];

/**
 * Reception walk (owner request 2026-10-19): the tabs of the dashboard workspace, in order. Each shows only with its
 * grant; a tab is current on its path and below it (`also` adds more — the Today board is the Appointments tab).
 */
export interface WorkspaceTab extends NavItem {
  also?: string[];
}

export const WORKSPACE_TABS: WorkspaceTab[] = [
  { to: '/dashboard', labelKey: 'common.dashboard', icon: LayoutDashboard, end: true },
  { to: '/appointments', labelKey: 'appointments.title', icon: CalendarDays, permissions: ['appointments:read'], also: ['/today'] },
  { to: '/waitlist', labelKey: 'waitlist.title', icon: ListOrdered, permissions: ['appointments:read'] },
  // 020 (MVP v1.15 §9 rule 19): its own grant — it gives no access to visits.
  { to: '/follow-ups', labelKey: 'nav.follow_ups', icon: CalendarCheck, permissions: ['follow_ups:read'] },
  { to: '/encounters', labelKey: 'nav.visits', icon: Stethoscope, permissions: ['encounters:read'] },
  { to: '/clinic-setup', labelKey: 'onboarding.title', icon: ClipboardList, permissions: ['organization:read'] },
];

export const visibleWorkspaceTabs = (canAny: (pairs: string[]) => boolean): WorkspaceTab[] =>
  WORKSPACE_TABS.filter((tab) => !tab.permissions || canAny(tab.permissions));

/**
 * #138, the owner's shape: two tiers instead of one long list. Tier one is the working day, ordered by what this viewer actually
 * touches - a clinician finds patients first, whoever works the money finds invoices and payments first, an owner gets the oversight
 * items - derived from the grants already held, with no settings screen. Tier two is what is needed monthly or at setup, and it sits
 * behind one control so it is a single line until somebody opens it. Nothing is removed: every item stays one click away, and the
 * grants are judged exactly as before.
 */
export type ViewerTier = 'clinician' | 'money' | 'owner';

/**
 * The owner is the holder of a grant no other role may carry (`organization:write`, an Owner-only pair in
 * `server/src/config/permissions.ts`), asked **first**: an owner also holds `encounters:read`, so asking the clinical
 * question first answered `clinician` for every owner and the owner order never ran. The owner order is also the fallback
 * for a viewer with none of the money grants, because it is the widest one.
 */
export const OWNER_MARKER_PERMISSIONS = ['organization:write'];

export const viewerTier = (canAny: (pairs: string[]) => boolean): ViewerTier =>
  canAny(OWNER_MARKER_PERMISSIONS) ? 'owner'
    : canAny(['encounters:read']) ? 'clinician'
      // 079 (WP-15 T098-03): a clinic that bought inventory or procurement without accounting works the money side of the app - its stock and its
      // suppliers - so it is ranked with the money viewers rather than falling through to the owner order.
      : canAny(['invoices:read', 'payments:read', 'accounting:read', 'inventory:read', 'procurement:read']) ? 'money' : 'owner';

/**
 * The working day, ranked explicitly, per viewer. Written as numbers rather than inherited from the order the items happen to sit in,
 * because "على حسب الاهميه فى اليوم" is a judgement about the day and it has to be visible enough to argue with. Lower is higher.
 *
 * The dashboard is first for everybody: it is where the app opens, so it is where the eye starts. Then what that viewer actually does
 * with the day - a clinician the patients in front of them, whoever works the money today's invoices and payments - and last the
 * things a day touches but does not start with (messages, the staff room, treatment plans). Anything not named here is not daily
 * work; it belongs below the line, and `tier: 'occasional'` is what says so.
 */
const DAILY_RANK: Record<ViewerTier, Record<string, number>> = {
  clinician: {
    '/dashboard': 0, '/patients': 10, '/billing/invoices': 20, '/billing/payments': 30, '/billing/collections': 35,
    '/billing/cash-summary': 40, '/billing/cash-counts': 50, '/treatment-plans': 60, '/messages': 70, '/staff-chat': 80,
  },
  money: {
    '/dashboard': 0, '/billing/invoices': 10, '/billing/payments': 20, '/billing/collections': 25, '/billing/cash-summary': 30,
    '/billing/cash-counts': 40, '/patients': 50, '/messages': 60, '/staff-chat': 70, '/treatment-plans': 80,
  },
  owner: {
    '/dashboard': 0, '/patients': 10, '/billing/invoices': 20, '/billing/payments': 30, '/billing/cash-summary': 40,
    '/billing/cash-counts': 50, '/billing/collections': 55, '/messages': 60, '/staff-chat': 70, '/treatment-plans': 80,
  },
};

/** The routes of the Administration section. An owner reaches those through *Clinic settings*, not the sidebar (050). */
export const ADMIN_SECTION_ROUTES: ReadonlySet<string> = new Set(
  (NAV_SECTIONS.find((section) => section.labelKey === 'nav.administration')?.items ?? []).map((item) => item.to),
);

/**
 * #138: the money that settles over a month rather than during a day. It is occasional work even for the person who owns it - an insurer
 * payment arrives over weeks, a patient's credit balance is touched rarely, doctor pay is month-end - so it belongs below the line, and
 * leaving it in the working day is what makes the working day stop meaning "today".
 */
const MONTH_END_ROUTES: ReadonlySet<string> = new Set(['/billing/receivables', '/billing/accounting/advances', '/billing/income']);

export interface SidebarTiers {
  daily: NavItem[];
  occasional: NavItem[];
}

/** The two tiers for this viewer, the daily one ordered by the role the grants describe. */
export const sidebarTiers = (canAny: (pairs: string[]) => boolean, canFullyAny: (pairs: string[]) => boolean = canAny): SidebarTiers => {
  const visible = visibleSections(canAny, canFullyAny).flatMap((section) => section.items);
  const ranks = DAILY_RANK[viewerTier(canAny)];
  // A daily item with no rank is a mistake in the table, not something to guess at: it sorts last, so the mistake shows.
  const rank = (to: string) => ranks[to] ?? Number.MAX_SAFE_INTEGER;
  const tierOf = (item: NavItem) => item.tier ?? (MONTH_END_ROUTES.has(item.to) ? 'occasional' : 'daily');
  return {
    daily: visible.filter((item) => tierOf(item) === 'daily').sort((a, b) => rank(a.to) - rank(b.to)),
    occasional: visible.filter((item) => tierOf(item) === 'occasional'),
  };
};

export interface SidebarGroup {
  /** The section's own label - what the group is responsible for. */
  labelKey: string;
  items: NavItem[];
}

export interface SidebarGroups {
  daily: SidebarGroup[];
  occasional: SidebarGroup[];
}

/**
 * #408: the two tiers, each cut into the sections the items already belong to. `sidebarTiers` flattens all four sections into
 * one list, so 26 entries sat in the menu with nothing saying what any group of them was for and every one had to be
 * recognised by name. A section with nothing visible in a tier is left out of that tier; inside a group the items keep the
 * role order `sidebarTiers` gave them.
 */
export const sidebarGroups = (
  canAny: (pairs: string[]) => boolean,
  canFullyAny: (pairs: string[]) => boolean = canAny,
  // T139: the modules the clinic runs, from the session. Filtered here rather than threaded through the tier and section helpers, so a page that
  // belongs to a switched-off module leaves the menu the same way a page the viewer has no grant for already does.
  hasFeature: (key: string) => boolean = () => true
): SidebarGroups => {
  const tiers = sidebarTiers(canAny, canFullyAny);
  const rankOf = new Map(tiers.daily.map((item, index) => [item.to, index]));
  const groupsOf = (tier: 'daily' | 'occasional'): SidebarGroup[] =>
    visibleSections(canAny, canFullyAny)
      .map((section) => ({
        labelKey: section.labelKey,
        items: section.items
          .filter((item) => tiers[tier].some((entry) => entry.to === item.to))
          .sort((a, b) => (rankOf.get(a.to) ?? Number.MAX_SAFE_INTEGER) - (rankOf.get(b.to) ?? Number.MAX_SAFE_INTEGER)),
      }))
      .filter((section) => section.items.length > 0);
  const keep = (groups: SidebarGroup[]): SidebarGroup[] =>
    groups
      .map((group) => ({ ...group, items: group.items.filter((item) => !item.feature || hasFeature(item.feature)) }))
      .filter((group) => group.items.length > 0);
  return { daily: keep(groupsOf('daily')), occasional: keep(groupsOf('occasional')) };
};

/** True when `pathname` is `base` or a page below it (`/encounters/123` is under `/encounters`). */
export const isUnder = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

/** Whether one item's grants allow it: `fullScope` asks `canFullyAny` (023), `narrowScope` a grant below full scope (050). */
const itemVisible = (item: NavItem, canAny: (pairs: string[]) => boolean, canFullyAny: (pairs: string[]) => boolean): boolean => {
  if (!item.permissions) return true;
  if (item.fullScope) return canFullyAny(item.permissions);
  if (item.narrowScope) return canAny(item.permissions) && !canFullyAny(item.permissions);
  return canAny(item.permissions);
};

/**
 * Sections and items the given grants allow (sections with no visible item disappear). A `fullScope` item asks
 * `canFullyAny` (023); a `narrowScope` item shows only below full scope (050); otherwise the item is judged by `canAny` alone.
 */
export const visibleSections = (canAny: (pairs: string[]) => boolean, canFullyAny: (pairs: string[]) => boolean = canAny): NavSection[] =>
  NAV_SECTIONS.map((section) => ({ ...section, items: section.items.filter((item) => itemVisible(item, canAny, canFullyAny)) }))
    .filter((section) => section.items.length > 0);
