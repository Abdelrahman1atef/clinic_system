import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import LanguageToggle from './LanguageToggle';
import TimeFormatToggle from './TimeFormatToggle';
import HeaderPatientSearch from './HeaderPatientSearch';

/** 64px top header: patient search (014 P1), language toggle and greeting (reference: .top-header). */
export default function TopHeader() {
  const { t } = useTranslation();
  const { user } = useAuth();

  return (
    <header className="flex h-header shrink-0 items-center gap-ds-4 border-b border-border bg-surface px-ds-7">
      <HeaderPatientSearch />
      <div className="ms-auto flex shrink-0 items-center gap-ds-4">
        <TimeFormatToggle />
        <LanguageToggle />
        <span className="text-md text-text-secondary">
          {t('dashboard.welcome_nav')}, {user?.first_name}
        </span>
      </div>
    </header>
  );
}
