import { useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Sidebar from './Sidebar';
import TopHeader from './TopHeader';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { setPreference, usePreference } from '../preferences/store';
import CookieNotice from '../components/auth/CookieNotice';
import ConnectionBanner from './ConnectionBanner';
import SessionWatch from './SessionWatch';
import TenantStatusBanner from './TenantStatusBanner';
import AnnouncementBanner from './AnnouncementBanner';
import EntitlementRefusal from './EntitlementRefusal';
import SetupBanner from './SetupBanner';
import SetupRefusal from './SetupRefusal';
import SupportSessionBanner from './SupportSessionBanner';
import { useAuth } from '../context/AuthContext';
import { BillAlertsProvider } from '../components/billing/BillAlerts';

/**
 * The control bar across the top (021 US17 — it stays visible on every page, visits included), the side menu under
 * it, and the content area that scrolls on its own, capped at the content width. The main-menu button folds the side
 * menu to a rail on wide screens (`sidebar_collapsed`, remembered on the account) and opens it as a drawer under `md`.
 */
export default function AppShell() {
  const { i18n } = useTranslation();
  const wide = useMediaQuery('(min-width: 768px)');
  const collapsed = usePreference('sidebar_collapsed');
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 047 (MVP v1.45 §6 rule 35): switching branch reloads the page in view for the new branch.
  const branchId = useAuth().user?.branch_id;

  useEffect(() => {
    document.documentElement.dir = i18n.language === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);

  const onMenu = () => {
    if (wide) setPreference('sidebar_collapsed', !collapsed);
    else setDrawerOpen(true);
  };

  return (
    <BillAlertsProvider key={branchId}>
    <div data-app-shell className="flex h-dvh flex-col overflow-hidden bg-bg text-text">
      <SupportSessionBanner />
      <TopHeader onMenu={onMenu} menuExpanded={wide ? !collapsed : drawerOpen} />
      <ConnectionBanner />
      <SessionWatch />
      <TenantStatusBanner />
      {/* 049 (MVP v1.47 §5 SR4, SR7): the clinic is not ready yet — the bar, and the toast of an action refused for it. */}
      <SetupBanner />
      <AnnouncementBanner />
      <EntitlementRefusal />
      <SetupRefusal />
      <div className="flex min-h-0 flex-1">
        <Sidebar collapsed={collapsed} wide={wide} drawerOpen={drawerOpen && !wide} onDrawerClose={() => setDrawerOpen(false)} />
        <main id="app-main" className="relative min-w-0 flex-1 overflow-y-auto overscroll-contain p-ds-7">
          <div key={branchId} className="mx-auto max-w-content">
            <CookieNotice />
            <Outlet />
          </div>
        </main>
      </div>
    </div>
    </BillAlertsProvider>
  );
}
