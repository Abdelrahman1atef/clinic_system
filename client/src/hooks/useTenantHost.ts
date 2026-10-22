import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../api/client';
import { tenantHost, tenantLogoUrl } from '../api/public';

/**
 * 034 (MVP v1.30 §25 L13): what the sign-in page shows on a clinic's address — its name in the page language and its
 * logo. A former address name moves to the current one; an unknown or deleted address gets a neutral page linking to
 * the main sign-in. The address only brands the page: who may enter is decided by the account (§6 rule 27).
 */
export type TenantBrand = { name: string; logoUrl: string | null };

export type TenantHostState =
  | { kind: 'loading' }
  | { kind: 'main' }
  | { kind: 'clinic'; brand: TenantBrand }
  | { kind: 'unknown'; mainUrl: string | null };

export function useTenantHost(): TenantHostState {
  const { i18n } = useTranslation();
  const [state, setState] = useState<TenantHostState>({ kind: 'loading' });

  useEffect(() => {
    let alive = true;
    tenantHost(window.location.host)
      .then((data) => {
        if (!alive) return;
        if ('main' in data) return setState({ kind: 'main' });
        if (data.redirect_to) {
          window.location.replace(`${data.redirect_to}${window.location.pathname}${window.location.search}`);
          return;
        }
        const name = i18n.language === 'ar' && data.name_ar ? data.name_ar : data.name;
        setState({ kind: 'clinic', brand: { name, logoUrl: data.has_logo ? tenantLogoUrl(data.slug) : null } });
      })
      .catch((err: unknown) => {
        if (!alive) return;
        // Only a clear "this address is nobody's" changes the page; any other failure (the network, another 404 from
        // an older API or a misrouted proxy) keeps the ordinary sign-in — nobody may be locked out by a wrong 404.
        const details = isApiError(err) ? (err.details as { code?: string; main_url?: string } | undefined) : undefined;
        if (isApiError(err) && err.status === 404 && details?.code === 'unknown_address') {
          return setState({ kind: 'unknown', mainUrl: details.main_url ?? null });
        }
        setState({ kind: 'main' });
      });
    return () => {
      alive = false;
    };
  }, [i18n.language]);

  return state;
}
