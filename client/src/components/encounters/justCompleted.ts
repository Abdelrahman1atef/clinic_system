/**
 * 021 research R11 (FR-030; MVP v1.16 §9 rule 21): the visit completed a moment ago in this tab. Set on a successful
 * *Complete visit*, it keeps the *Next steps* panel through a reload and is cleared when the user leaves the visit, so a
 * later visit never shows it. Storage can be unavailable (private windows, blocked site data): every access is guarded.
 */
export const JUST_COMPLETED_KEY = 'visit.justCompleted';

export const readJustCompleted = (): string | null => {
  try {
    return sessionStorage.getItem(JUST_COMPLETED_KEY);
  } catch {
    return null;
  }
};

export const markJustCompleted = (encounterId: string) => {
  try {
    sessionStorage.setItem(JUST_COMPLETED_KEY, encounterId);
  } catch {
    // The panel still shows for this page view.
  }
};

export const clearJustCompleted = () => {
  try {
    sessionStorage.removeItem(JUST_COMPLETED_KEY);
  } catch {
    // Nothing to clear.
  }
};
