import type { ReactNode } from 'react';
import { UiPreferencesProvider } from './ui';
import { usePreference } from '../preferences/store';

/** 027: feeds the shared kit the user's time-format preference (the kit never imports the app's preference store). */
export default function KitPreferences({ children }: { children: ReactNode }) {
  return <UiPreferencesProvider timeFormat={usePreference('time_format')}>{children}</UiPreferencesProvider>;
}
