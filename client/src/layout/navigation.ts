import type { LucideIcon } from 'lucide-react';
import {
  BookMarked, Building2, CalendarCheck, CalendarDays, ClipboardList, Download, History, LayoutDashboard, ListOrdered, Settings, ShieldCheck, Stethoscope, Umbrella, UserCog, Users,
} from 'lucide-react';

export interface NavItem {
  to: string;
  labelKey: string;
  icon: LucideIcon;
  end?: boolean;
  /** Any of these `resource:action` grants shows the item; omitted = always visible (spec §20). */
  permissions?: string[];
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
      { to: '/dashboard', labelKey: 'common.dashboard', icon: LayoutDashboard, end: true },
      { to: '/patients', labelKey: 'common.patients', icon: Users, permissions: ['patients:read'] },
      { to: '/appointments', labelKey: 'appointments.title', icon: CalendarDays, permissions: ['appointments:read'] },
      { to: '/waitlist', labelKey: 'waitlist.title', icon: ListOrdered, permissions: ['appointments:read'] },
      // 020 (MVP v1.15 §9 rule 19): its own grant — it gives no access to visits.
      { to: '/follow-ups', labelKey: 'nav.follow_ups', icon: CalendarCheck, permissions: ['follow_ups:read'] },
      { to: '/encounters', labelKey: 'nav.visits', icon: Stethoscope, permissions: ['encounters:read'] },
      { to: '/treatment-plans', labelKey: 'nav.treatment_plans', icon: ClipboardList, permissions: ['treatment_plans:read'] },
      { to: '/admin/clinical-catalog', labelKey: 'nav.clinical_catalog', icon: BookMarked, permissions: ['clinical_catalog:read'] },
    ],
  },
  {
    labelKey: 'nav.administration',
    items: [
      { to: '/admin/users', labelKey: 'common.users_management', icon: UserCog, permissions: ['users:read'] },
      { to: '/admin/roles', labelKey: 'common.roles_management', icon: ShieldCheck, permissions: ['roles:read'] },
      { to: '/admin/org', labelKey: 'common.settings', icon: Settings, permissions: ['organization:read'] },
      { to: '/admin/branch', labelKey: 'common.branch_settings', icon: Building2, permissions: ['branches:write'] },
      // 021 US19 (MVP v1.16 §20): the list is maintained by Owner, Admin and Accountant; everyone else only picks from it.
      { to: '/admin/insurance-companies', labelKey: 'nav.insurance_companies', icon: Umbrella, permissions: ['insurance_companies:write'] },
      { to: '/admin/audit-logs', labelKey: 'common.audit_log', icon: History, permissions: ['audit_logs:read'] },
      // 021 US14 (clinical_exchange): cohort export — Owner/Admin only.
      { to: '/admin/clinical-export', labelKey: 'nav.clinical_export', icon: Download, permissions: ['clinical_data:export_cohort'] },
    ],
  },
];

/** Sections and items the given grants allow (sections with no visible item disappear). */
export const visibleSections = (canAny: (pairs: string[]) => boolean): NavSection[] =>
  NAV_SECTIONS.map((section) => ({ ...section, items: section.items.filter((item) => !item.permissions || canAny(item.permissions)) })).filter(
    (section) => section.items.length > 0
  );
