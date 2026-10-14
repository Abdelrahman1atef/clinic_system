import { Activity, Building2, LayoutDashboard, LifeBuoy, ScrollText, Users, UserCog, type LucideIcon } from 'lucide-react';
import type { PlatformPermission } from '../permissions';

export interface NavItem {
  to: string;
  /** Translation key under `nav.`. */
  label: string;
  icon: LucideIcon;
  /** The permission that shows the entry (UI only — the API decides). Absent = every signed-in administrator. */
  permission?: PlatformPermission;
  /** Match the path exactly (the overview at `/`). */
  end?: boolean;
}

/**
 * 027 (contracts/ui.md): the console's menu, filtered by role. Later stories add Overview, Clinics, Staff search,
 * Health and Audit log here, each with its permission.
 */
export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'overview', icon: LayoutDashboard, permission: 'overview:read', end: true },
  { to: '/tenants', label: 'tenants', icon: Building2, permission: 'tenants:read' },
  { to: '/staff', label: 'staff', icon: LifeBuoy, permission: 'support:act' },
  { to: '/health', label: 'health', icon: Activity, permission: 'health:read' },
  { to: '/audit', label: 'audit', icon: ScrollText, permission: 'audit:read' },
  { to: '/admins', label: 'admins', icon: UserCog, permission: 'admins:manage' },
  { to: '/account', label: 'account', icon: Users },
];
