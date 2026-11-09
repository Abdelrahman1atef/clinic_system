import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { usePreference } from '../preferences/store';
import { setPrintContext } from '../reports/printContext';

/**
 * 062 FR-001: tells the report footer who is printing and for which clinic (the signed-in user, the session's organisation, their time format and the interface
 * translator), so every PDF built while this is mounted ends each page with the clinic, the printing moment, the printing user and "page x of y".
 */
export default function PrintContextSync() {
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const timeFormat = usePreference('time_format');
  const organization = user?.organization;

  useEffect(() => {
    if (!user) {
      setPrintContext(null);
      return;
    }
    setPrintContext({
      clinic: organization ? { name: organization.name, name_ar: organization.name_ar } : null,
      user: { name: `${user.first_name} ${user.last_name}`.trim(), name_ar: user.first_name_ar ? `${user.first_name_ar} ${user.last_name_ar ?? ''}`.trim() : null },
      timeFormat,
      t,
    });
    return () => setPrintContext(null);
    // the translator changes with the language
  }, [user, organization, timeFormat, t, i18n.language]);

  return null;
}
