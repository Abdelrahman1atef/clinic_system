import type { LucideIcon } from 'lucide-react';
import {
  Banknote, BookMarked, BriefcaseMedical, Building2, CalendarCheck, CalendarDays, ChartColumn, ClipboardList, Coins, CreditCard, Download, Archive, FileCheck2, FileLock2, FileText, Globe, Filter, Gauge, HandCoins, History, Layers, LifeBuoy, Landmark, LayoutDashboard, ListOrdered, Megaphone, MessageSquareText, MessagesSquare, Pill, Receipt, Scale, Settings, ShieldCheck, Stethoscope, TextQuote, Umbrella, Undo2, UserCog, Users, Wallet,
} from 'lucide-react';

export const CLINICAL_CONTENT_PERMISSIONS = ['clinical_catalog:read', 'text_suggestions:write', 'services:write', 'drug_catalog:write', 'visit_documents:wording'];

export interface NavItem {
  to: string;
  labelKey: string;
  icon: LucideIcon;
  end?: boolean;
  /** Any of these `resource:action` grants shows the item; omitted = always visible (spec §20). */
  permissions?: string[];
  /** 023: the grant must be held with full scope — own-records / summary holders (a doctor's Messages Read) do not see the item. */
  fullScope?: boolean;
  /**
   * 050 (MVP v1.48 §12 rule 37): the item is for holders **below** full scope only — *My collections* for a Payments Read (a)
   * holder; a full holder reaches anyone's collections from the cash summary instead.
   */
  narrowScope?: boolean;
  /** Reception walk: the item also shows as current on these paths (and below them) — the workspace tabs. */
  activeFor?: string[];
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
      { to: '/reports', labelKey: 'nav.reports', icon: ChartColumn, permissions: ['reports:read'] },
      { to: '/patients', labelKey: 'common.patients', icon: Users, permissions: ['patients:read'] },
      // 023 US3 (contracts/ui.md *Navigation*): the branch's message log — Messages Read at full scope (Owner, Admin,
      // Receptionist); a doctor's summary scope reads only their own patients' history in the patient hub.
      { to: '/messages', labelKey: 'nav.messages', icon: MessageSquareText, permissions: ['messages:read'], fullScope: true },
      { to: '/staff-chat', labelKey: 'staffChat.title', icon: MessagesSquare, permissions: ['staff_chat:read'] },
      { to: '/treatment-plans', labelKey: 'nav.treatment_plans', icon: ClipboardList, permissions: ['treatment_plans:read'] },
      { to: '/admin/clinical-catalog', labelKey: 'nav.clinical_catalog', icon: BookMarked, permissions: ['clinical_catalog:read'] },
    ],
  },
  {
    // 022 (billing): the invoices, payments, receivables, cash summary and provider income items are added by their pages.
    // 050 (MVP v1.48, owner decisions 2026-10-28): the Receptionist sees two — *Invoices* and *My collections*; Owner, Admin and
    // Accountant keep their five; a doctor keeps Invoices, Receivables and Provider income (their own).
    labelKey: 'nav.billing',
    items: [
      { to: '/billing/accounting', labelKey: 'accounting.title', icon: BookMarked, permissions: ['accounting:setup'] },
      { to: '/billing/accounting/review', labelKey: 'accounting.events.title', icon: FileCheck2, permissions: ['accounting:read'] },
      { to: '/billing/accounting/allocations', labelKey: 'accounting.allocations.title', icon: Scale, permissions: ['accounting:read'] },
      { to: '/billing/accounting/advances', labelKey: 'accounting.advances.title', icon: Wallet, permissions: ['payments:read'] },
      { to: '/billing/accounting/payers', labelKey: 'accounting.payer_review.title', icon: FileText, permissions: ['invoices:read'] },
      { to: '/billing/accounting/payroll', labelKey: 'accounting.payroll.title', icon: Wallet, permissions: ['accounting_payroll:read'] },
      { to: '/billing/accounting/operations', labelKey: 'accounting.operations.title', icon: Layers, permissions: ['accounting:read'] },
      { to: '/billing/accounting/reports', labelKey: 'accounting.reports_workspace.title', icon: ChartColumn, permissions: ['accounting:read'] },
      // 022 US2: the invoice list — Invoices Read (a doctor sees their own visits' invoices).
      { to: '/billing/invoices', labelKey: 'nav.invoices', icon: Receipt, permissions: ['invoices:read'] },
      // 050 (§12 rule 37): what I recorded today and the hand-over slip — Payments Read below full scope (the Receptionist's (a)).
      { to: '/billing/collections', labelKey: 'nav.my_collections', icon: HandCoins, permissions: ['payments:read'], narrowScope: true },
      // 022 US3: the payments — Payments Read at full scope (Owner, Admin, Accountant; 050: not the Receptionist's (a)).
      { to: '/billing/payments', labelKey: 'nav.payments', icon: Banknote, permissions: ['payments:read'], fullScope: true },
      // 022 US8: what the insurance companies owe — 050: Income Read (never the Receptionist).
      { to: '/billing/receivables', labelKey: 'nav.receivables', icon: Landmark, permissions: ['income:read'] },
      // 022 US9: the day's cash — Payments Read at full scope (050).
      { to: '/billing/cash-summary', labelKey: 'nav.cash_summary', icon: Coins, permissions: ['payments:read'], fullScope: true },
      // v1.63.13 (§12 rule 47): the cash counts - Cash Counts Read at full scope (Owner, Admin, Accountant); a Doctor / Assistant / Receptionist reads their own on *My collections*.
      { to: '/billing/cash-counts', labelKey: 'nav.cash_counts', icon: Scale, permissions: ['cash_counts:read'], fullScope: true },
      // 022 US10: provider income — 050: Income Read (a doctor reads their own, the accounts desk anyone's; never the Receptionist).
      { to: '/billing/income', labelKey: 'nav.provider_income', icon: Wallet, permissions: ['income:read'] },
      // 058: the additional costs waiting for the financial approval - Additional Costs Approve (Owner, Accountant; Admin when granted).
      { to: '/billing/approvals', labelKey: 'nav.pending_approvals', icon: ShieldCheck, permissions: ['additional_costs:approve'] },
      // v1.63.8 (§12 rule 44): the return requests waiting for a credit note - Invoices Update (Owner, Admin, Accountant).
      { to: '/billing/returns', labelKey: 'nav.return_requests', icon: Undo2, permissions: ['invoices:update'] },
    ],
  },
  {
    // 024 (contracts/ui.md *Navigation*): patient segments and the campaigns sent from them — Segmentation Read (Owner, Admin).
    labelKey: 'nav.marketing',
    items: [
      { to: '/marketing/segments', labelKey: 'nav.segments', icon: Filter, permissions: ['segmentation:read'] },
      { to: '/marketing/campaigns', labelKey: 'nav.campaigns', icon: Megaphone, permissions: ['segmentation:read'] },
    ],
  },
  {
    labelKey: 'nav.administration',
    items: [
      { to: '/admin/users', labelKey: 'common.users_management', icon: UserCog, permissions: ['users:read'] },
      { to: '/admin/roles', labelKey: 'common.roles_management', icon: ShieldCheck, permissions: ['roles:read'] },
      { to: '/admin/org', labelKey: 'common.settings', icon: Settings, permissions: ['organization:read'] },
      { to: '/admin/staff-chat', labelKey: 'staffChat.settings', icon: MessagesSquare, permissions: ['staff_chat:manage'] },
      { to: '/admin/branch', labelKey: 'common.branch_settings', icon: Building2, permissions: ['branches:write'] },
      // 021 US19 (MVP v1.16 §20): the list is maintained by Owner, Admin and Accountant; everyone else only picks from it.
      { to: '/admin/insurance-companies', labelKey: 'nav.insurance_companies', icon: Umbrella, permissions: ['insurance_companies:write'] },
      // 022 US1 (contracts/ui.md *Sidebar*): the price list and the billing settings — Services Write (Owner, Admin) edits
      // them; the front desk (Invoices Create) reads the price list (spec US1 scenario 4). Doctors use the procedure dialog.
      { to: '/admin/services', labelKey: 'nav.services', icon: BriefcaseMedical, permissions: ['services:write', 'invoices:create'] },
      { to: '/admin/billing', labelKey: 'nav.billing_settings', icon: Receipt, permissions: ['services:write'] },
      // 023 US4 (contracts/ui.md *Navigation*): message templates and automatic messages — Message Templates Write (Owner, Admin).
      { to: '/admin/communication', labelKey: 'nav.communication', icon: MessagesSquare, permissions: ['message_templates:write'] },
      // 040 (MVP v1.36 §3 S7): the clinic's text suggestions for long text fields — Text Suggestions Write (Owner, Admin).
      { to: '/admin/clinical-content', labelKey: 'nav.manage_clinical_options', icon: BookMarked, permissions: CLINICAL_CONTENT_PERMISSIONS },
      { to: '/admin/text-suggestions', labelKey: 'nav.text_suggestions', icon: TextQuote, permissions: ['text_suggestions:write'] },
      // 053 (MVP v1.51 §28 RX13): the clinic's drug list for prescriptions — Drug Catalog Write (Owner, Admin).
      { to: '/admin/drugs', labelKey: 'nav.drug_catalog', icon: Pill, permissions: ['drug_catalog:write'] },
      // 053 phase 1b (MVP v1.51 §28 RX18): the clinic's prescription sets — Drug Catalog Write (Owner, Admin).
      { to: '/admin/prescription-sets', labelKey: 'nav.prescription_sets', icon: Layers, permissions: ['drug_catalog:write'] },
      // v1.63.14 (MVP §29 VD7): the wording of the medical report and the review notice - Visit Documents Wording (Owner, Admin).
      { to: '/admin/document-wording', labelKey: 'nav.document_wording', icon: FileText, permissions: ['visit_documents:wording'] },
      // 028 (FR-022): the plan, its modules and limits — Plan Read (Owner, Admin).
      { to: '/admin/plan', labelKey: 'nav.plan_usage', icon: Gauge, permissions: ['plan:read'] },
      // 032 (MVP v1.27 §25 part 3): the subscription — plan, payment, card and invoices — Subscription Read (Owner).
      { to: '/admin/subscription', labelKey: 'nav.subscription', icon: CreditCard, permissions: ['subscription:read'] },
      // 028 US8 (§25 P46, P51): who from the platform may help, and the sessions so far - Support Access Read (Owner).
      { to: '/admin/support-access', labelKey: 'nav.support_access', icon: LifeBuoy, permissions: ['support_access:read'] },
      // 034 (MVP v1.30 §25 part 4): the clinic's data (export, deletion — Owner), patients' data requests (Owner, Admin) and the
      // clinic's address and custom domains (Owner changes, Admin reads).
      { to: '/admin/clinic-data', labelKey: 'nav.clinic_data', icon: Archive, permissions: ['tenant_data:export'] },
      { to: '/admin/data-requests', labelKey: 'nav.data_requests', icon: FileLock2, permissions: ['data_requests:read'] },
      { to: '/admin/address', labelKey: 'nav.address_domains', icon: Globe, permissions: ['domains:read'] },
      // 063 (MVP v1.63 §12 rule 43): the clinic's ZATCA e-invoicing - E-invoicing Read (Owner, Admin, Accountant).
      { to: '/admin/einvoicing', labelKey: 'nav.einvoicing', icon: FileCheck2, permissions: ['einvoicing:read'] },
      { to: '/admin/audit-logs', labelKey: 'common.audit_log', icon: History, permissions: ['audit_logs:read'] },
      // 021 US14 (clinical_exchange): cohort export — Owner/Admin only.
      { to: '/admin/clinical-export', labelKey: 'nav.clinical_export', icon: Download, permissions: ['clinical_data:export_cohort'] },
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
  { to: '/clinic-settings', labelKey: 'dashboard.clinic_settings', icon: Settings, permissions: ['organization:read'] },
  { to: '/clinic-setup', labelKey: 'onboarding.title', icon: ClipboardList, permissions: ['organization:read'] },
];

export const visibleWorkspaceTabs = (canAny: (pairs: string[]) => boolean): WorkspaceTab[] =>
  WORKSPACE_TABS.filter((tab) => !tab.permissions || canAny(tab.permissions));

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
  NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => itemVisible(item, canAny, canFullyAny)),
  })).filter((section) => section.items.length > 0);
