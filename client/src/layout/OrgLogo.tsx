import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Stethoscope } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useOrgLogo } from './logoStore';

/**
 * 021 US17 (FR-108, FR-112): the start of the control bar — the organisation's uploaded logo, or its name (Arabic
 * name in Arabic) while there is none; the app name for a session stored before 021. Leads to the dashboard.
 */
export default function OrgLogo() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const organization = user?.organization;
  const name = (i18n.language.startsWith('ar') && organization?.name_ar) || organization?.name || t('common.app_name');
  const url = useOrgLogo(user?.organization_id);

  return (
    <Link
      to="/dashboard"
      className="flex min-w-0 shrink items-center gap-ds-2 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {url ? (
        <img src={url} alt={name} className="h-9 w-auto max-w-[160px] object-contain" />
      ) : (
        <>
          <Stethoscope className="h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
          <span className="max-w-[120px] truncate text-lg font-bold text-text sm:max-w-[220px]" title={name}>
            {name}
          </span>
        </>
      )}
    </Link>
  );
}
