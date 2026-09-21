import type { LucideIcon } from 'lucide-react';
import { LayoutDashboard, Settings, UserCog, Users } from 'lucide-react';

export interface NavItem {
  to: string;
  labelKey: string;
  icon: LucideIcon;
  end?: boolean;
}

export interface NavSection {
  labelKey: string;
  items: NavItem[];
}

/** Sidebar navigation. Later modules append items here; the Sidebar renders whatever it finds. */
export const NAV_SECTIONS: NavSection[] = [
  {
    labelKey: 'nav.main',
    items: [
      { to: '/dashboard', labelKey: 'common.dashboard', icon: LayoutDashboard, end: true },
      { to: '/patients', labelKey: 'common.patients', icon: Users },
    ],
  },
  {
    labelKey: 'nav.administration',
    items: [
      { to: '/admin/users', labelKey: 'common.users_management', icon: UserCog },
      { to: '/admin/org', labelKey: 'common.settings', icon: Settings },
    ],
  },
];
