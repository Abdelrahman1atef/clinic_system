import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import { IconWrapper } from '@clinic/ui';
import LanguageToggle from './LanguageToggle';

export interface AuthLayoutProps {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}

/** The centred card of the sign-in screens (same look as the clinic app's, with the console's name). */
export default function AuthLayout({ title, children, footer }: AuthLayoutProps) {
  const { t, i18n } = useTranslation();

  useEffect(() => {
    document.documentElement.dir = i18n.language === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);

  return (
    <div className="auth-backdrop flex min-h-dvh flex-col items-center justify-center gap-ds-5 p-ds-5">
      <div className="perforated-top relative w-full max-w-[440px] overflow-hidden rounded-lg border border-border bg-surface p-ds-8 shadow-lg">
        <LanguageToggle className="absolute end-ds-4 top-ds-4" />
        <div className="mb-ds-7 flex flex-col items-center gap-ds-3">
          <IconWrapper label={t('common.app_name')}>
            <ShieldCheck />
          </IconWrapper>
          <span className="text-lg font-bold text-text">{t('common.app_name')}</span>
        </div>
        <h1 className="mb-ds-6 text-center text-[22px] font-semibold leading-tight text-text">{title}</h1>
        {children}
        {footer && <div className="mt-ds-5 flex flex-col items-center gap-ds-2 text-center text-sm">{footer}</div>}
      </div>
    </div>
  );
}
