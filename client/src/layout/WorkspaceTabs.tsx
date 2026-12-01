import { Link, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, cn } from '../components/ui';
import { usePermissions } from '../hooks/usePermissions';
import { isUnder, visibleWorkspaceTabs } from './navigation';
import { useSetupState } from '../components/setup/useSetupState';

/**
 * Reception walk (owner request 2026-10-19): Dashboard, Appointments, Waitlist, Follow-ups and Visits are one place.
 * One sidebar entry (Dashboard) and these tabs across the top of each of the five pages — every tab is still its own
 * address, so links, the back button and bookmarks keep working. A tab shows only with its grant; with a single tab the
 * bar is not drawn.
 */
export function WorkspaceTabs() {
  const { t } = useTranslation();
  const { canAny } = usePermissions();
  const { state: setupState } = useSetupState();
  const { pathname } = useLocation();
  const tabs = visibleWorkspaceTabs(canAny);
  if (tabs.length < 2) return null;

  return (
    // Never scrolls sideways (owner, 2026-10-22): the tabs wrap onto a second line on a narrow screen instead.
    <nav aria-label={t('workspace.tabs_label')} className="-mt-ds-2 mb-ds-5 border-b border-border">
      <ul className="flex flex-wrap gap-x-ds-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const current = tab.end ? pathname === tab.to : [tab.to, ...(tab.also ?? [])].some((base) => isUnder(pathname, base));
          return (
            <li key={tab.to}>
              <Link
                to={tab.to}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  '-mb-px flex items-center gap-ds-2 border-b-2 px-ds-3 py-ds-3 text-md font-medium transition-colors duration-base ease-ds md:px-ds-4',
                  current ? 'border-primary font-bold text-primary' : 'border-transparent text-text-secondary hover:text-text'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {t(tab.labelKey)}
                {tab.to === '/clinic-setup' && setupState && !setupState.ready && (
                  <Badge variant="warning" className="px-2 py-0 text-xs" aria-label={t('setup.banner', { count: setupState.items.filter((item) => item.required && !item.done).length })}>
                    {setupState.items.filter((item) => item.required && !item.done).length}
                  </Badge>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The layout route around the five workspace pages: the tabs, then the page. */
export default function WorkspaceLayout() {
  return (
    <>
      <WorkspaceTabs />
      <Outlet />
    </>
  );
}
