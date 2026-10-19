import { Activity, BarChart3, CreditCard, FileText, TrendingUp, Megaphone, Building2, Filter, Stethoscope, Contact, LayoutDashboard, Layers, LifeBuoy, ScrollText, Settings as SettingsIcon, ToggleRight, Users, UserCog, type LucideIcon } from 'lucide-react';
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
  /** The menu group heading it sits under (028: Operate, Commerce, Growth, Platform); shown on wide screens. */
  group?: 'operate' | 'commerce' | 'growth' | 'platform';
}

/**
 * 027 (contracts/ui.md): the console's menu, filtered by role. Later stories add Overview, Clinics, Staff search,
 * Health and Audit log here, each with its permission.
 */
export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'overview', icon: LayoutDashboard, permission: 'overview:read', end: true, group: 'operate' },
  { to: '/tenants', label: 'tenants', icon: Building2, permission: 'tenants:read', group: 'operate' },
  { to: '/staff', label: 'staff', icon: LifeBuoy, permission: 'support:act', group: 'operate' },
  { to: '/support-sessions', label: 'support_sessions', icon: LifeBuoy, permission: 'support:read_only', group: 'operate' },
  { to: '/health', label: 'health', icon: Activity, permission: 'health:read', group: 'operate' },
  { to: '/plans', label: 'plans', icon: Layers, permission: 'plans:read', group: 'commerce' },
  { to: '/feature-flags', label: 'feature_flags', icon: ToggleRight, permission: 'plans:read', group: 'commerce' },
  // 032: subscriptions, platform invoices and revenue.
  { to: '/subscriptions', label: 'subscriptions', icon: CreditCard, permission: 'billing:read', group: 'commerce' },
  { to: '/platform-invoices', label: 'platform_invoices', icon: FileText, permission: 'billing:read', group: 'commerce' },
  { to: '/revenue', label: 'revenue', icon: TrendingUp, permission: 'revenue:read', group: 'commerce' },
  { to: '/leads', label: 'leads', icon: Contact, permission: 'leads:read', group: 'growth' },
  { to: '/specialties', label: 'specialties', icon: Stethoscope, permission: 'registry:read', group: 'growth' },
  { to: '/demand', label: 'demand', icon: BarChart3, permission: 'demand:read', group: 'growth' },
  { to: '/funnel', label: 'funnel', icon: Filter, permission: 'demand:read', group: 'growth' },
  { to: '/announcements', label: 'announcements', icon: Megaphone, permission: 'announcements:write', group: 'platform' },
  { to: '/audit', label: 'audit', icon: ScrollText, permission: 'audit:read', group: 'platform' },
  { to: '/admins', label: 'admins', icon: UserCog, permission: 'admins:manage', group: 'platform' },
  { to: '/settings', label: 'settings', icon: SettingsIcon, permission: 'settings:write', group: 'platform' },
  { to: '/account', label: 'account', icon: Users, group: 'platform' },
];
