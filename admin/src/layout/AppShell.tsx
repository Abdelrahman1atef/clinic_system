import { Fragment, Suspense, useEffect } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LogOut, ShieldCheck } from 'lucide-react';
import { Badge, Button, Skeleton, cn } from '@clinic/ui';
import { useAuth } from '../context/AuthContext';
import LanguageToggle from './LanguageToggle';
import ThemeMenu from './ThemeMenu';
import { NAV_ITEMS } from './navigation';

/**
 * The console's frame: a header across the top (name, role, theme, language, sign out), the menu beside it (above the page on
 * a narrow screen) and the page. The menu shows only what the administrator's role may open.
 */
export default function AppShell() {
  const { t, i18n } = useTranslation();
  const { admin, can, signOut } = useAuth();

  useEffect(() => {
    document.documentElement.dir = i18n.language === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);

  const items = NAV_ITEMS.filter((item) => !item.permission || can(item.permission));

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg text-text">
      <header className="flex h-header shrink-0 items-center justify-between gap-ds-3 border-b border-border bg-surface px-ds-5">
        <span className="flex items-center gap-ds-2 text-lg font-bold text-text">
          <ShieldCheck className="h-5 w-5 text-primary" aria-hidden="true" />
          {t('common.app_name')}
        </span>
        <div className="flex items-center gap-ds-3">
          {admin && (
            <span className="hidden items-center gap-ds-2 sm:flex">
              <span className="text-md text-text-secondary">{admin.name}</span>
              <Badge variant="primary">{t(`roles.${admin.role}`)}</Badge>
            </span>
          )}
          <ThemeMenu />
          <LanguageToggle />
          <Button variant="secondary" size="sm" onClick={() => void signOut()}>
            <LogOut className="h-4 w-4" aria-hidden="true" />
            {t('nav.sign_out')}
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav aria-label={t('nav.menu')} className="flex shrink-0 gap-ds-1 overflow-x-auto border-b border-border bg-surface p-ds-2 md:w-sidebar md:flex-col md:overflow-y-auto md:border-b-0 md:border-e">
          {items.map((item, index) => (
            <Fragment key={item.to}>
              {item.group && item.group !== items[index - 1]?.group && (
                <span className="hidden px-ds-4 pt-ds-3 text-sm font-semibold text-text-faint md:block">{t(`nav.groups.${item.group}`)}</span>
              )}
            <NavLink
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-ds-3 whitespace-nowrap rounded-md px-ds-4 py-ds-3 text-md font-medium transition',
                  isActive ? 'bg-primary-light text-primary' : 'text-text-secondary hover:bg-table-header hover:text-text'
                )
              }
            >
              <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              {t(`nav.${item.label}`)}
            </NavLink>
            </Fragment>
          ))}
        </nav>
        <main id="app-main" className="min-w-0 flex-1 overflow-y-auto overscroll-contain p-ds-5 md:p-ds-7">
          <div className="mx-auto max-w-content">
            {/* 026 (FR-040): a page is its own chunk, so the frame - header, menu, the page you came from - stays put while the next
                one loads, instead of the whole screen falling back to the shell-level placeholder. The placeholder is the guard's own
                skeleton: an empty box looks like a click that was ignored. */}
            <Suspense fallback={<div className="p-ds-7"><Skeleton className="h-8 w-48" /></div>}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
