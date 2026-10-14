import { createContext, useContext, type ReactNode } from 'react';

/**
 * 027 (FR-040): the few user preferences a kit component reads, supplied by the host app so the kit never imports an
 * app's preference store. Without a provider the defaults apply (12-hour clock).
 */
export type TimeFormat = '12h' | '24h';

export interface UiPreferences {
  timeFormat: TimeFormat;
}

const DEFAULTS: UiPreferences = { timeFormat: '12h' };

const UiPreferencesContext = createContext<UiPreferences>(DEFAULTS);

export const UiPreferencesProvider = ({ timeFormat, children }: { timeFormat: TimeFormat; children: ReactNode }) => (
  <UiPreferencesContext.Provider value={{ timeFormat }}>{children}</UiPreferencesContext.Provider>
);

export const useUiPreferences = (): UiPreferences => useContext(UiPreferencesContext);
