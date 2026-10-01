/**
 * 021 research R5 (MVP v1.16 §7 rule 11): cursor paging of the patient timeline across every source.
 *
 * Items are ordered newest first by `date`, then by `type` and `id` (both descending) so that items of different
 * sources sharing one timestamp still have one fixed order. The cursor is the key of the last item of a page —
 * base64url of `date|type|id` — and the next page holds the items strictly after it in that order.
 *
 * A source turns the cursor into a bound on its own column with the `before*` builders below (Prisma `where`
 * fragments, built from plain objects so this file needs no database access).
 */

export const DEFAULT_TIMELINE_LIMIT = 50;
export const MAX_TIMELINE_LIMIT = 100;

export interface TimelineCursor {
  /** ISO timestamp of the item (`toISOString()` form). */
  at: string;
  type: string;
  id: string;
}

export interface TimelinePage {
  /** Only items after this one (exclusive). */
  before?: TimelineCursor;
  /** How many items the caller wants; a source may return fewer, never needs to return more. */
  limit: number;
}

/** The fields of a timeline item that order it. */
export interface TimelineKey {
  date: string;
  type: string;
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TYPE = /^[a-z_]{1,40}$/;

export const encodeCursor = (key: TimelineKey): string => Buffer.from(`${key.date}|${key.type}|${key.id}`, 'utf8').toString('base64url');

/** The cursor in `raw`, or `null` when it is not one this API produced. */
export const decodeCursor = (raw: unknown): TimelineCursor | null => {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 200 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  const parts = Buffer.from(raw, 'base64url').toString('utf8').split('|');
  if (parts.length !== 3) return null;
  const [at, type, id] = parts;
  const time = new Date(at);
  if (Number.isNaN(time.getTime()) || time.toISOString() !== at || !TYPE.test(type) || !UUID.test(id)) return null;
  return { at, type, id };
};

/** Newest first; ties by type, then id, both descending. */
export const compareTimeline = (a: TimelineKey, b: TimelineKey): number => {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.type !== b.type) return a.type < b.type ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
};

/** True when `key` comes after the cursor in timeline order (it belongs to a later page). */
export const isAfterCursor = (key: TimelineKey, cursor: TimelineCursor): boolean => compareTimeline(key, { date: cursor.at, type: cursor.type, id: cursor.id }) > 0;

/**
 * What a source of `type` keeps of the rows at the cursor's very timestamp: all of them (its type sorts after the
 * cursor's), none (before it), or — same type — those with a smaller id.
 */
type Tie = 'include' | 'exclude' | { idBelow: string };

const tieFor = (type: string, cursor: TimelineCursor): Tie => (type < cursor.type ? 'include' : type > cursor.type ? 'exclude' : { idBelow: cursor.id });

const onTie = (tie: Tie, equal: Record<string, unknown>) =>
  tie === 'include' ? [equal] : tie === 'exclude' ? [] : [{ ...equal, id: { lt: tie.idBelow } }];

/**
 * A timestamp column (`created_at`, `completed_at`): rows strictly before the cursor, plus the tie rule at the
 * cursor's timestamp. Spread into a Prisma `where`; ordering must be `[{ [field]: 'desc' }, { id: 'desc' }]`.
 */
export const beforeTimestamp = <W>(field: string, type: string, page: TimelinePage): W => {
  if (!page.before) return {} as W;
  const at = new Date(page.before.at);
  return { AND: [{ OR: [{ [field]: { lt: at } }, ...onTie(tieFor(type, page.before), { [field]: at })] }] } as W;
};

const dayOf = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);

/**
 * A date column whose item time is that day's midnight (UTC) — e.g. `encounter_date`. A cursor later than
 * midnight on the same day leaves every row of that day strictly before it.
 */
export const beforeDay = <W>(field: string, type: string, page: TimelinePage): W => {
  if (!page.before) return {} as W;
  const day = dayOf(page.before.at);
  const tie: Tie = page.before.at.slice(10) === 'T00:00:00.000Z' ? tieFor(type, page.before) : 'include';
  return { AND: [{ OR: [{ [field]: { lt: day } }, ...onTie(tie, { [field]: day })] }] } as W;
};

/**
 * A date column plus an `HH:mm` time column whose item time is `date T HH:mm:00.000Z` — the appointment. Order by
 * `[{ [dateField]: 'desc' }, { [timeField]: 'desc' }, { id: 'desc' }]`.
 */
export const beforeDateAndTime = <W>(dateField: string, timeField: string, type: string, page: TimelinePage): W => {
  if (!page.before) return {} as W;
  const { at } = page.before;
  const day = dayOf(at);
  const minute = at.slice(11, 16);
  const tie: Tie = at.slice(16) === ':00.000Z' ? tieFor(type, page.before) : 'include';
  return {
    AND: [{ OR: [{ [dateField]: { lt: day } }, { [dateField]: day, [timeField]: { lt: minute } }, ...onTie(tie, { [dateField]: day, [timeField]: minute })] }],
  } as W;
};
