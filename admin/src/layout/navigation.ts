import { ScrollText, Users, UserCog, type LucideIcon } from 'lucide-react';
import type { PlatformPermission } from '../permissions';

export interface NavItem {
  to: string;
  /** Translation key under `nav.`. */
  label: string;
  icon: LucideIcon;
  /** The permission that shows the entry (UI only — the API decides). Absent = every signed-in administrator. */
  permission?: PlatformPermission;
}

/**
 * 027 (contracts/ui.md): the console's menu, filtered by role. Later stories add Overview, Clinics, Staff search,
 * Health and Audit log here, each with its permission.
 */
export const NAV_ITEMS: NavItem[] = [
  { to: '/audit', label: 'audit', icon: ScrollText, permission: 'audit:read' },
  { to: '/admins', label: 'admins', icon: UserCog, permission: 'admins:manage' },
  { to: '/account', label: 'account', icon: Users },
];
