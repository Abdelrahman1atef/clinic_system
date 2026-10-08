import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { personNames } from '../../utils/names';

/**
 * The home page's heading (021 smoke walk 1, as `ClinicDashboard`): *Welcome back, <name>* — the Arabic name in the
 * Arabic interface — over the clinic's day written out in the reader's language.
 */
export const useDashboardHeading = (date: string) => {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const name = user ? personNames(user, i18n.language).primary : '';
  const subtitle = new Date(`${date}T00:00:00Z`).toLocaleDateString(i18n.language.startsWith('ar') ? 'ar-SA' : 'en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  return { title: t('dashboard.greeting', { name }), subtitle };
};
