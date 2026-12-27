import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Stethoscope } from 'lucide-react';
import { IconWrapper } from '../components/ui';
import LanguageToggle from './LanguageToggle';
import ConnectionBanner from './ConnectionBanner';

export interface AuthLayoutProps {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Rendered under the card, e.g. the development-only quick sign-in list on the login page. */
  below?: ReactNode;
  /** 034 (§25 L13): on a clinic's own address, its name and logo replace the product's. */
  brand?: { name: string; logoUrl: string | null } | null;
  /** A roomier card (560 px) for the longer forms, e.g. sign-up. */
  wide?: boolean;
}

/** Centered "ticket" card on a tinted backdrop (reference: .auth-wrapper, .auth-card with perforation). */
export default function AuthLayout({ title, children, footer, below, brand, wide = false }: AuthLayoutProps) {
  const { t, i18n } = useTranslation();

  useEffect(() => {
    document.documentElement.dir = i18n.language === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);

  return (
    <div className="auth-backdrop flex min-h-dvh flex-col items-center justify-center gap-ds-5 p-ds-5">
      {/* Issue #950: the sign-in screen says the service is not answering. It used to be a white page with nothing on it,
          and the banner lived only inside `AppShell`, which nobody signed out ever reaches. */}
      <ConnectionBanner className="self-stretch" />
      <div className={`perforated-top ticket-print relative w-full ${wide ? 'max-w-[560px]' : 'max-w-[420px]'} overflow-hidden rounded-lg border border-border bg-surface p-ds-8 shadow-lg`}>
        <LanguageToggle className="absolute end-ds-4 top-ds-4" />
        <div className="mb-ds-7 flex flex-col items-center gap-ds-3">
          {brand?.logoUrl ? (
            <img src={brand.logoUrl} alt="" className="h-14 w-14 rounded-md object-contain" />
          ) : (
            <IconWrapper label={brand?.name ?? t('common.app_name')}>
              <Stethoscope />
            </IconWrapper>
          )}
          <span className="text-lg font-bold text-text">{brand?.name ?? t('common.app_name')}</span>
        </div>
        <h1 className="mb-ds-6 text-center text-[22px] font-semibold leading-tight text-text">{title}</h1>
        {children}
        {footer && <div className="mt-ds-5 flex flex-col items-center gap-ds-2 text-center text-sm">{footer}</div>}
      </div>
      {below}
    </div>
  );
}
