import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useAuth } from '../../context/AuthContext';
import { personNames } from '../../utils/names';
import { dateLocale } from '../../utils/date';

/** Anyone `personNames` can read a name for (the signed-in user, or a person in a list). */
type Named = Parameters<typeof personNames>[0];

/**
 * The home page's greeting: *Welcome back, <name>* — the Arabic name in the Arabic interface — and, for a person who
 * has no name yet, the plain translated greeting rather than a blank or a stand-in.
 *
 * Owner's report 2026-12-22: a clinic installed from the desktop setup greeted its Owner as *OWNER account*, in
 * English, inside the Arabic interface. The heading was printing whatever name the account held, and that account
 * held one nobody had typed: the setup creates the Owner before anyone writes a name, and `bootstrap` used to fill
 * in "Owner" / "Account" itself. So: the person's name when there is one, the plain greeting when there is not.
 */
export const greetingTitle = (user: Named | null | undefined, language: string, t: TFunction): string => {
  const name = user ? personNames(user, language).primary : '';
  return name ? t('dashboard.greeting', { name }) : t('dashboard.welcome_nav');
};

/**
 * The home page's heading (021 smoke walk 1, as `ClinicDashboard`): the greeting over the clinic's day written out in
 * the reader's language.
 */
export const useDashboardHeading = (date: string) => {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const subtitle = new Date(`${date}T00:00:00Z`).toLocaleDateString(dateLocale(i18n.language), {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  return { title: greetingTitle(user, i18n.language, t), subtitle };
};
