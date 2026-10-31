import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Menu } from 'lucide-react';
import { Button } from '../components/ui';
import LanguageToggle from './LanguageToggle';
import TimeFormatToggle from './TimeFormatToggle';
import HeaderPatientSearch from './HeaderPatientSearch';
import OrgLogo from './OrgLogo';
import AlertsBell from './AlertsBell';
import QueueDrawerButton from './QueueDrawerButton';
import UserMenu from './UserMenu';
import BranchSwitcher from './BranchSwitcher';
import HelpButton from '../components/help/HelpButton';

// DEVELOPMENT ONLY (feature 055): the dev clock; `import.meta.env.DEV` is the literal `false` in a production build.
const DevClockControl = import.meta.env.DEV ? lazy(() => import('./DevClockControl')) : null;

export interface TopHeaderProps {
  /** The main-menu button: collapses / expands the side menu, or opens it as a drawer on a narrow screen. */
  onMenu: () => void;
  /** Whether the side menu is shown in full (wide screens) or the drawer is open (narrow screens). */
  menuExpanded: boolean;
}

/**
 * 021 US17 (FR-108–FR-111, research R31, contracts/ui.md §11): the control bar on top of every signed-in page, visits
 * included — main-menu button, the organisation's logo (or name), the patient search (014), the waiting-list panel, the
 * alerts bell, the time-format and language switches (in the user menu on narrow screens) and the user menu. There is
 * no light/dark control (dark mode is a later feature).
 */
export default function TopHeader({ onMenu, menuExpanded }: TopHeaderProps) {
  const { t } = useTranslation();

  return (
    <header className="flex h-header shrink-0 items-center gap-ds-2 border-b border-border bg-surface px-ds-3 md:gap-ds-4 md:px-ds-5">
      <Button variant="ghost" size="sm" iconOnly aria-label={t('topbar.menu')} aria-expanded={menuExpanded} onClick={onMenu}>
        <Menu className="h-5 w-5" aria-hidden="true" />
      </Button>
      <OrgLogo />
      {/* Final walk 2026-10-23: on a phone the search shrank to a 30 px box on top of the waiting-room button — it starts
          at sm (the dashboard and the Patients page keep their own search on a phone). */}
      <div className="hidden min-w-0 flex-1 sm:block">
        <HeaderPatientSearch />
      </div>
      <div className="flex-1 sm:hidden" aria-hidden="true" />
      <div className="flex shrink-0 items-center gap-ds-1 md:gap-ds-2">
        {/* 047 (MVP v1.45 §6 rule 35): only for someone who works in more than one branch. */}
        <BranchSwitcher className="hidden md:block" />
        <QueueDrawerButton />
        <AlertsBell />
        <TimeFormatToggle className="hidden lg:block" />
        <div className="hidden lg:block">
          <LanguageToggle />
        </div>
        {DevClockControl && (
          <Suspense fallback={null}>
            <DevClockControl />
          </Suspense>
        )}
        <HelpButton />
        <UserMenu />
      </div>
    </header>
  );
}
