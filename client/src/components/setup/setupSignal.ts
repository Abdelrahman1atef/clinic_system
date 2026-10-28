/**
 * 049 (MVP v1.47 §5 SR7): one signal for the views of the *Finish setup* list — the dashboard card, the banner over every screen —
 * which live in different subtrees from the screens that fix a step (Billing settings, Users, branch hours). A save there announces
 * it and both views read the list again; a `setup_required` refusal does the same (another tab may have changed the setting).
 */
export const SETUP_CHANGED_EVENT = 'setup:changed';

/** Announce that something the setup list counts may have changed (a fee, the billing settings, a provider, branch hours). */
export const notifySetupChanged = (): void => {
  window.dispatchEvent(new Event(SETUP_CHANGED_EVENT));
};
