import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import LanguageToggle from './LanguageToggle';

/** 64px top header: language toggle and greeting (reference: .top-header). */
export default function TopHeader() {
  const { t } = useTranslation();
  const { user } = useAuth();

  return (
    <header className="flex h-header shrink-0 items-center justify-end gap-ds-4 border-b border-border bg-surface px-ds-7">
      <LanguageToggle />
      <span className="text-md text-text-secondary">
        {t('dashboard.welcome_nav')}, {user?.first_name}
      </span>
    </header>
  );
}
