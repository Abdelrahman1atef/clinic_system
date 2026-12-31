import { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Settings } from 'lucide-react';
import { Button, Modal, cn } from '../components/ui';
import { ADMIN_SECTION_ROUTES, isUnder, sidebarGroups, type NavItem, type SidebarGroup } from './navigation';
import { usePermissions } from '../hooks/usePermissions';
import { useEntitlements } from '../hooks/useEntitlements';
import { useBillAlerts } from '../components/billing/BillAlerts';
import { POLL_INTERVAL_MS } from '../components/appointments/todayGroups';
import { conversations, STAFF_CHAT_READ_EVENT } from '../api/staffChat';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';

/** The navigation itself: grouped links with the inset-bar active state (reference: .sidebar*); `rail` = icons only. */
/**
 * #138: the line under the one control. It says what the list behind it is for and names no page, because the list differs by
 * viewer: the earlier gloss named "the books, the reports and the settings" to a receptionist whose second tier is one entry
 * they can open and none of those three. A summary of one or two entries is not a summary, so under four the line is dropped.
 */
const MORE_NOTE_MIN_ITEMS = 4;

function SidebarNav({ rail, onNavigate, unreadChat }: { rail: boolean; onNavigate?: () => void; unreadChat: number }) {
  const { t } = useTranslation();
  const { canAny, canFullyAny, roles } = usePermissions();
  // T139: the modules the clinic runs, from the same session payload the API enforces from - a switched-off module's entry leaves the menu.
  const { canOpen } = useEntitlements();
  const { pathname } = useLocation();
  // 060 (MVP v1.60 §12 rule 40): the Invoices entry carries the number of bills to collect in the active branch.
  const { eligible, count } = useBillAlerts();
  // #138, the owner's shape: two tiers. The working day first, in the order this viewer's grants say they work; everything needed
  // monthly or at setup behind one control, so it is a single line until somebody opens it. Nothing is removed - both tiers are one
  // click apart - and the grants are judged exactly as before.
  // #408: the same two tiers, cut into the sections the items belong to, so each group says what it is for.
  // A records module the clinic switched off stays in the menu - it is read-only, not gone (T139) - so the predicate is `canOpen`, not `hasFeature`.
  const groups = sidebarGroups(canAny, canFullyAny, canOpen);
  // 050: an owner reaches the Administration pages through *Clinic settings*, so they stay out of the sidebar for that role.
  const occasional: SidebarGroup[] = roles.includes('owner')
    ? groups.occasional
        .map((group) => ({ ...group, items: group.items.filter((item) => !ADMIN_SECTION_ROUTES.has(item.to)) }))
        .filter((group) => group.items.length > 0)
    : groups.occasional;
  const onOccasional = occasional.some((group) => group.items.some((item) => isUnder(pathname, item.to)));
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => { if (onOccasional) setMoreOpen(true); }, [onOccasional]);
  const link = (item: NavItem) => {
    const Icon = item.icon;
    const label = t(item.labelKey);
    const alsoActive = item.activeFor?.some((base) => isUnder(pathname, base)) ?? false;
    const chat = item.to === '/staff-chat';
    const badge = chat ? unreadChat : eligible && item.to === '/billing/invoices' ? count : 0;
    return (
      <NavLink key={item.to} to={item.to} end={item.end} title={label} onClick={onNavigate}
        className={({ isActive }) => cn(
          'relative mb-[2px] flex items-center gap-ds-3 rounded-sm py-ds-3 text-md font-medium text-text transition-colors duration-base ease-ds hover:bg-sidebar-hover',
          rail ? 'justify-center px-0' : 'px-[14px]',
          (isActive || alsoActive) && 'inset-bar-start bg-primary-light font-bold text-primary')}>
        <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
        {rail ? <span className="sr-only">{label}</span> : <span className="truncate" title={label}>{label}</span>}
        {badge > 0 && (
          <span data-testid={chat ? 'staff-chat-badge' : 'bills-badge'} aria-label={t(chat ? 'staffChat.unread' : 'bill_alerts.badge', { count: badge })}
            className={cn('min-w-[20px] rounded-pill bg-danger px-[6px] text-center text-[11px] font-bold text-on-primary', rail ? 'absolute end-1 top-1' : 'ms-auto')}>
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </NavLink>
    );
  };
  // The section's own label. In the rail the icons carry the names in their tooltips, so the label is for screen readers only.
  const heading = (group: SidebarGroup) => (
    <div key={group.labelKey}
      className={cn('pb-ds-1 pt-ds-3 text-[11px] font-semibold uppercase tracking-wide text-text-faint', rail ? 'sr-only' : 'px-[14px]')}>
      {t(group.labelKey)}
    </div>
  );
  return (
    <nav className={cn('flex-1 overflow-y-auto overscroll-contain py-ds-4', rail ? 'px-ds-2' : 'px-[14px]')}>
      {groups.daily.map((group) => (
        <div key={group.labelKey} data-testid={`nav-section-${group.labelKey}`}>
          {heading(group)}
          {group.items.map(link)}
        </div>
      ))}
      {occasional.length > 0 && (
        <div className="mt-ds-4 border-t border-border pt-ds-2">
          {/* The design system's own button, as every other control on this screen: the disclosure is a button, so it is `Button`. */}
          <Button variant="ghost" size="sm" data-testid="nav-more" aria-expanded={moreOpen} onClick={() => setMoreOpen((open) => !open)}
            className={cn('flex w-full items-baseline gap-ds-2 rounded-sm text-[13px] font-semibold text-text-muted hover:bg-sidebar-hover',
              rail ? 'justify-center px-0' : 'justify-start px-[14px] py-ds-2')}>
            {!rail && <span aria-hidden="true" className="w-[10px] shrink-0 text-text-faint">{moreOpen ? '\u2212' : '+'}</span>}
            <span className="text-start">{t('nav.more')}</span>
          </Button>
          {!rail && occasional.reduce((total, group) => total + group.items.length, 0) >= MORE_NOTE_MIN_ITEMS && (
            <div className="mb-ds-1 px-[14px] ps-[26px] text-[11px] font-normal leading-snug text-text-faint">{t('nav.more_note')}</div>
          )}
          {moreOpen && occasional.map((group) => (
            <div key={group.labelKey} data-testid={`nav-section-${group.labelKey}`}>
              {heading(group)}
              {group.items.map(link)}
            </div>
          ))}
        </div>
      )}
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
