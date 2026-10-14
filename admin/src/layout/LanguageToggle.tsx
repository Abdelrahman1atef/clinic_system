import { Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@clinic/ui';

/** Switches between English and Arabic — in the console header and on the sign-in screens. */
export default function LanguageToggle({ className }: { className?: string }) {
  const { t, i18n } = useTranslation();
  const toggle = () => {
    void i18n.changeLanguage(i18n.language === 'ar' ? 'en' : 'ar');
  };
  return (
    <Button variant="secondary" size="sm" className={className} onClick={toggle} aria-label={t('common.language')}>
      <Globe className="h-4 w-4" aria-hidden="true" />
      {i18n.language === 'ar' ? 'English' : 'العربية'}
    </Button>
  );
}
