import { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Settings } from 'lucide-react';
import { Button, Modal, cn } from '../components/ui';
import { isUnder, visibleSections } from './navigation';
import { usePermissions } from '../hooks/usePermissions';
import { useBillAlerts } from '../components/billing/BillAlerts';
import { POLL_INTERVAL_MS } from '../components/appointments/todayGroups';
import { conversations, STAFF_CHAT_READ_EVENT } from '../api/staffChat';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';

/** The navigation itself: grouped links with the inset-bar active state (reference: .sidebar*); `rail` = icons only. */
function SidebarNav({ rail, onNavigate, unreadChat }: { rail: boolean; onNavigate?: () => void; unreadChat: number }) {
  const { t } = useTranslation();
  const { canAny, canFullyAny, roles } = usePermissions();
  const { pathname } = useLocation();
  // 060 (MVP v1.60 §12 rule 40): the Invoices entry carries the number of bills to collect in the active branch.
  const { eligible, count } = useBillAlerts();
  const sections = visibleSections(canAny, canFullyAny).filter(
    (section) => !(roles.includes('owner') && section.labelKey === 'nav.administration')
  );

  return (
    <nav className={cn('flex-1 overflow-y-auto overscroll-contain py-ds-4', rail ? 'px-ds-2' : 'px-[14px]')}>
      {sections.map((section) => (
        <div key={section.labelKey}>
          {rail ? (
            // The section names stay for screen readers; a rule separates the groups on screen.
            <div className="mb-ds-2 mt-ds-3 border-t border-border first:mt-0 first:border-t-0">
              <span className="sr-only">{t(section.labelKey)}</span>
            </div>
          ) : (
            <div className="mb-[10px] mt-ds-5 px-[14px] text-[11px] font-bold uppercase tracking-[0.8px] text-text-faint first:mt-0">
              {t(section.labelKey)}
            </div>
          )}
          {section.items.map((item) => {
            const Icon = item.icon;
            const label = t(item.labelKey);
            const alsoActive = item.activeFor?.some((base) => isUnder(pathname, base)) ?? false;
            const chat = item.to === '/staff-chat';
            const badge = chat ? unreadChat : eligible && item.to === '/billing/invoices' ? count : 0;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={rail ? label : undefined}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cn(
                    'relative mb-[2px] flex items-center gap-ds-3 rounded-sm py-ds-3 text-md font-medium text-text transition-colors duration-base ease-ds hover:bg-sidebar-hover',
                    rail ? 'justify-center px-0' : 'px-[14px]',
                    (isActive || alsoActive) && 'inset-bar-start bg-primary-light font-bold text-primary'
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
                    data-testid={chat ? 'staff-chat-badge' : 'bills-badge'}
                    aria-label={t(chat ? 'staffChat.unread' : 'bill_alerts.badge', { count: badge })}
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

function ClinicSettingsLink({ rail, onNavigate }: { rail: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { roles } = usePermissions();
  if (!roles.includes('owner')) return null;
  const label = t('organization.title');
  return (
    <div className={cn('shrink-0 border-t border-border p-ds-3', rail && 'px-ds-2')}>
      <Button variant="ghost" className={cn('w-full border border-border', rail ? 'justify-center px-0' : 'justify-start')} aria-label={label} title={rail ? label : undefined} onClick={() => {
        onNavigate?.();
        navigate('/clinic-settings');
      }}>
        <Settings className="h-5 w-5 shrink-0" aria-hidden="true" />
        {rail && <span className="sr-only">{label}</span>}
        {!rail && label}
      </Button>
    </div>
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
  const { can } = usePermissions();
  const { user } = useAuth();
  const membershipId = can('staff_chat', 'read') ? user?.id : undefined;
  const [chatUnread, setChatUnread] = useState<{ membershipId: string; count: number }>();
  const unreadChat = chatUnread?.membershipId === membershipId ? chatUnread?.count ?? 0 : 0;

  useEffect(() => {
    if (!membershipId) return;
    let pending: AbortController | undefined;
    const refresh = async () => {
      if (document.visibilityState === 'hidden') return;
      pending?.abort();
      const request = new AbortController();
      pending = request;
      try {
        const items = await conversations(request.signal);
        if (!request.signal.aborted) setChatUnread({ membershipId, count: items.reduce((total, item) => total + item.unread, 0) });
      } catch (error) {
        if (!request.signal.aborted && isApiError(error) && error.status === 403) setChatUnread({ membershipId, count: 0 });
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener(STAFF_CHAT_READ_EVENT, refresh);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener(STAFF_CHAT_READ_EVENT, refresh);
    };
  }, [membershipId]);

  if (!wide) {
    return (
      <Modal open={drawerOpen} onClose={onDrawerClose} variant="sheet" side="start" size="sm" title={t('topbar.menu')}>
        <div className="flex h-full flex-col">
          <SidebarNav rail={false} onNavigate={onDrawerClose} unreadChat={unreadChat} />
          <ClinicSettingsLink rail={false} onNavigate={onDrawerClose} />
        </div>
      </Modal>
    );
  }

  return (
    <aside
      data-app-chrome
      className={cn(
        'flex h-full shrink-0 flex-col border-e border-border bg-surface transition-[width] duration-base ease-ds',
        collapsed ? 'w-sidebar-rail' : 'w-sidebar'
      )}
      aria-label={t('topbar.menu')}
      data-collapsed={collapsed ? 'true' : 'false'}
    >
      <SidebarNav rail={collapsed} unreadChat={unreadChat} />
      <ClinicSettingsLink rail={collapsed} />
    </aside>
  );
}
