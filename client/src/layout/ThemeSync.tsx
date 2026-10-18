import { useEffect } from 'react';
import { applyThemeChoice, startThemeSync } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { setPreferenceLocally, setPreferenceSaving, usePreference } from '../preferences/store';

/**
 * 030 (MVP v1.25 §3 T3, T6; research R6): keeps the page in the signed-in user's theme. The account's `theme`
 * preference wins once someone is signed in; signed-out pages keep what this browser last used (theme-init.js already
 * painted it). A choice made in another tab arrives through storage and is shown here without being sent again. During
 * a support session nothing is saved to the staff member's account (FR-014).
 */
export default function ThemeSync() {
  const { user } = useAuth();
  const theme = usePreference('theme');
  const signedIn = !!user;
  const supportSession = !!user?.support_session;

  useEffect(() => startThemeSync((choice) => setPreferenceLocally('theme', choice)), []);

  useEffect(() => {
    setPreferenceSaving(!supportSession);
  }, [supportSession]);

  useEffect(() => {
    if (signedIn) applyThemeChoice(theme);
  }, [signedIn, theme]);

  return null;
}
