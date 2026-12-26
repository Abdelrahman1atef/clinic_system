/**
 * 079 WP-14 T092-02 (FR-056, G55; #826): what a notification may show **outside the session** - a Windows notification, a tray balloon, anything
 * that renders on a lock screen and stays in the Action Center after the user has signed out.
 *
 * The rule is a redaction, and it is written as an allow-list because that is the only shape that fails closed. A deny-list of known patient-bearing
 * keys would pass the next key nobody thought of straight through to the lock screen; an allow-list drops it, and the reader of the notification
 * still sees the full text in the app, where it belongs.
 *
 * Two lists, and both are enforced by a test that reads the listeners' own source: a parameter is either **safe to render natively** (a count, a
 * date, a time, a channel, a currency amount - nothing that names a person) or **classified as not native with its reason**. A new listener that
 * adds a parameter and classifies it nowhere fails the suite, which is the point: the decision is made when the event is written, not when somebody
 * notices a patient's name on a reception monitor.
 */

/** Parameters a native surface may render. Everything else is dropped before the text is interpolated. */
export const NATIVE_PARAMS: ReadonlySet<string> = new Set([
  'count', // how many, never who
  'date',
  'time',
  'amount',
  'currency',
  'channel', // "whatsapp" / "sms" - a transport, not a person
]);

/**
 * Parameters that exist and must never reach a native surface, each with the reason it is here. This list is documentation as much as a check:
 * it is what the source-scanning test compares a listener's parameters against.
 */
export const NOT_NATIVE_PARAMS: Readonly<Record<string, string>> = {
  patient: 'a patient name on a lock screen is the disclosure FR-056 exists to prevent',
  user: 'the staff member a notification is about; native surfaces are already read by that person',
  reason: 'free text a clinician typed, which can carry anything, including a diagnosis',
  name: 'a person or place named by the event; whether it is safe depends on the event, so it is never native',
  name_ar: 'the same name in Arabic',
};

export interface NativeRenderable {
  title_key: string;
  body_key: string;
  params: unknown;
  action_url: string | null;
  id: string;
  event_key: string | null;
}

export interface NativeNotification {
  /** The same title the app shows: it is written from a catalogue key and names nobody. */
  title: string;
  /** The body, rendered from the allow-listed parameters only. */
  body: string;
  action_url: string | null;
  id: string;
  event_key: string | null;
}

/** The parameters that survive: an allow-list, so an unrecognised key is dropped rather than passed through. */
export const nativeParams = (params: unknown): Record<string, unknown> => {
  if (!params || typeof params !== 'object' || Array.isArray(params)) return {};
  return Object.fromEntries(Object.entries(params as Record<string, unknown>).filter(([key]) => NATIVE_PARAMS.has(key)));
};

/**
 * Renders a notification for a surface outside the session. `render` is the caller's own title/body function (the service's `present` uses the
 * request's language), so this stays free of i18n and of the database: it decides *what may be shown*, not how the words are written.
 */
export const nativeRender = (
  row: NativeRenderable,
  render: (key: string, params: Record<string, unknown>) => string
): NativeNotification => {
  const params = nativeParams(row.params);
  return {
    title: render(row.title_key, params),
    body: render(row.body_key, params),
    action_url: row.action_url,
    id: row.id,
    event_key: row.event_key,
  };
};
