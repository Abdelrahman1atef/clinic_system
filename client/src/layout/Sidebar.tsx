import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Settings } from 'lucide-react';
import { Button, Modal, cn } from '../components/ui';
import { isUnder, visibleSections } from './navigation';
import { usePermissions } from '../hooks/usePermissions';
import { useBillAlerts } from '../components/billing/BillAlerts';

/**
 * 068: two tones of one menu — `field` on the teal side menu of wide screens, `sheet` inside the narrow-screen drawer, which
 * is a white panel. The selected item takes its own fill in both (no bar down one side).
 */
const TONES = {
  field: {
    group: 'text-rail-muted',
    rule: 'border-rail-hover',
    link: 'text-rail-text hover:bg-rail-hover focus-visible:outline-rail-text',
    active: 'bg-rail-active font-bold text-rail-active-text hover:bg-rail-active',
    settings: 'rail',
  },
  sheet: {
    group: 'text-text-faint',
    rule: 'border-border',
    link: 'text-text hover:bg-sidebar-hover',
    active: 'bg-primary-soft font-bold text-primary-strong hover:bg-primary-soft',
    settings: 'ghost',
  },
} as const;

/** The navigation itself: grouped links, the current one filled (reference: .sidebar*); `rail` = icons only. */
function SidebarNav({ rail, tone, onNavigate }: { rail: boolean; tone: keyof typeof TONES; onNavigate?: () => void }) {
  const look = TONES[tone];
  const { t } = useTranslation();
  const { canAny, canFullyAny, roles } = usePermissions();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // 060 (MVP v1.60 §12 rule 40): the Invoices entry carries the number of bills to collect in the active branch.
  const { eligible, count } = useBillAlerts();
  const sections = visibleSections(canAny, canFullyAny);

  return (
    <nav className={cn('flex-1 overflow-y-auto overscroll-contain py-ds-4', rail ? 'px-ds-2' : 'px-[14px]')}>
      {sections.map((section) => section.labelKey === 'nav.administration' && roles.includes('owner') ? (
        <Button key={section.labelKey} variant={look.settings} className="w-full justify-start" aria-label={t('dashboard.clinic_settings')} onClick={() => {
          onNavigate?.();
          navigate('/dashboard#setup');
        }}>
          <Settings className="h-5 w-5 shrink-0" aria-hidden="true" />
          {!rail && t('dashboard.clinic_settings')}
        </Button>
      ) : (
        <div key={section.labelKey}>
          {rail ? (
            // The section names stay for screen readers; a rule separates the groups on screen.
            <div className={cn('mb-ds-2 mt-ds-3 border-t first:mt-0 first:border-t-0', look.rule)}>
              <span className="sr-only">{t(section.labelKey)}</span>
            </div>
          ) : (
            <div className={cn('mb-[10px] mt-ds-5 px-[14px] text-[12px] font-semibold first:mt-0', look.group)}>
              {t(section.labelKey)}
            </div>
          )}
          {section.items.map((item) => {
            const Icon = item.icon;
            const label = t(item.labelKey);
            const alsoActive = item.activeFor?.some((base) => isUnder(pathname, base)) ?? false;
            const badge = eligible && item.to === '/billing/invoices' && count > 0 ? count : 0;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={rail ? label : undefined}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cn(
                    'relative mb-[2px] flex items-center gap-ds-3 rounded-sm py-ds-3 text-md transition-colors duration-base ease-ds',
                    rail ? 'justify-center px-0' : 'px-[14px]',
                    isActive || alsoActive ? look.active : cn('font-medium', look.link)
                  )
                }
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                {rail ? (
                  <span className="sr-only">{label}</span>
                ) : (
                  <span className="truncate" title={label}>
                    {label}
                  </span>
                )}
                {badge > 0 && (
                  <span
                    data-testid="bills-badge"
                    aria-label={t('bill_alerts.badge', { count: badge })}
                    className={cn('min-w-[20px] rounded-pill bg-danger px-[6px] text-center text-[11px] font-bold text-on-primary', rail ? 'absolute end-1 top-1' : 'ms-auto')}
                  >
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

export interface SidebarProps {
  /** Wide screens: the side menu folded to a rail of icons (the `sidebar_collapsed` preference). */
  collapsed: boolean;
  /** Narrow screens: the menu is a drawer, open or closed. */
  wide: boolean;
  drawerOpen: boolean;
  onDrawerClose: () => void;
}

/**
 * 021 US17 (FR-109, research R31): the side menu — 264px wide, or a rail of icons with the labels as tooltips, as the
 * user chose with the main-menu button (remembered on their account); under the `md` breakpoint a drawer opened by
 * that button. The user block and the sign-out buttons moved to the top bar's user menu.
 */
export default function Sidebar({ collapsed, wide, drawerOpen, onDrawerClose }: SidebarProps) {
  const { t } = useTranslation();

  if (!wide) {
    return (
      <Modal open={drawerOpen} onClose={onDrawerClose} variant="sheet" side="start" size="sm" title={t('topbar.menu')}>
        <SidebarNav rail={false} tone="sheet" onNavigate={onDrawerClose} />
      </Modal>
    );
  }

  return (
    <aside
      data-app-chrome
      className={cn(
        // 068: the side menu is the teal field of the palette.
        'flex h-full shrink-0 flex-col bg-rail text-rail-text transition-[width] duration-base ease-ds',
        collapsed ? 'w-sidebar-rail' : 'w-sidebar'
      )}
      aria-label={t('topbar.menu')}
      data-collapsed={collapsed ? 'true' : 'false'}
    >
      <SidebarNav rail={collapsed} tone="field" />
    </aside>
  );
}
