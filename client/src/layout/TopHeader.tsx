import { Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/ui';

/** 64px top header: language toggle and greeting (reference: .top-header). */
export default function TopHeader() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();

  const toggleLanguage = () => {
    void i18n.changeLanguage(i18n.language === 'ar' ? 'en' : 'ar');
  };

  return (
    <header className="flex h-header shrink-0 items-center justify-end gap-ds-4 border-b border-border bg-surface px-ds-7">
      <Button variant="secondary" size="sm" onClick={toggleLanguage} aria-label={t('common.language')}>
        <Globe className="h-4 w-4" aria-hidden="true" />
        {i18n.language === 'ar' ? 'English' : 'العربية'}
      </Button>
      <span className="text-md text-text-secondary">
        {t('dashboard.welcome_nav')}, {user?.first_name}
      </span>
    </header>
  );
}
