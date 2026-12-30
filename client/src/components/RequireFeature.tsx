import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEntitlements } from '../hooks/useEntitlements';

/**
 * T139: a page whose module the clinic has switched off.
 *
 * The server's 403 is the enforcement - every request on that page is refused with `module_not_entitled` whether or not this exists. This is the
 * courtesy in front of it: a person who typed the address, or followed a link they saved, gets one sentence saying the clinic does not run this
 * rather than a screen of failed requests that reads as a broken program. It reads `hasFeature` from the session, which is the resolver's own answer,
 * so the page and the menu cannot disagree.
 */
export const RequireFeature = ({ feature, children }: { feature: string; children: ReactNode }) => {
  const { t } = useTranslation();
  const { hasFeature } = useEntitlements();
  if (hasFeature(feature)) return <>{children}</>;
  return (
    <div className="mx-auto max-w-content p-ds-7">
      <h1 className="text-h2 font-semibold text-text">{t('control.not_in_clinic_title')}</h1>
      <p className="mt-2 text-md text-text-secondary">{t('control.not_in_clinic_body')}</p>
    </div>
  );
};

export default RequireFeature;
