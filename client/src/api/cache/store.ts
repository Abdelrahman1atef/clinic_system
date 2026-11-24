/**
 * 069 (client data cache): the one in-memory store behind every cached read — HTTP answers kept by the API client and
 * answers kept by `useCachedQuery`. Memory only, per tab: nothing reaches page storage (the session and patient data never
 * do — constitution, MVP §6 rules 14–16). Forgotten on sign-out, on a session that ends, and whenever the signed-in
 * clinic or person changes (`enterScope`).
 */

export interface CacheEntry<T = unknown> {
  readonly value: T;
  /** `now()` when the answer arrived. */
  readonly storedAt: number;
  readonly tags: readonly string[];
  /** Made stale by any saved change (see `CachePolicy.volatile`). */
  readonly volatile: boolean;
  /** Marked stale by a change: shown only where the policy allows an old answer, and asked again. */
  readonly stale: boolean;
  /** Milliseconds after `storedAt` the answer is dropped. */
  readonly keepFor: number;
  readonly size: number;
}

export interface EntryMeta {
  tags: readonly string[];
  volatile: boolean;
  keepFor: number;
  size?: number;
}

/** What a change makes stale: entries carrying one of `tags`, and with `volatile` every volatile entry too. */
export interface Invalidation {
  tags?: readonly string[];
  volatile?: boolean;
}

/** Why a watcher is told: an answer arrived, a change made the key stale, or everything was forgotten. */
export type ChangeReason = 'answer' | 'stale' | 'cleared';

interface Watcher {
  tags: readonly string[];
  volatile: boolean;
  listener: (reason: ChangeReason) => void;
}

interface InFlight {
  promise: Promise<unknown>;
  startEpoch: number;
  tags: readonly string[];
  volatile: boolean;
}

/** Bounds that keep a long day at the front desk from growing the tab without limit (least recently used goes first). */
export const MAX_ENTRIES = 300;
export const MAX_TOTAL_SIZE = 8_000_000;
/** The size counted for a parsed answer (a string counts its length). */
const OBJECT_SIZE = 2_000;

let clock: () => number = () => Date.now();
/** Tests move the clock instead of waiting; without an argument the real clock comes back. */
export const setCacheClock = (fn?: () => number) => {
  clock = fn ?? (() => Date.now());
};
export const now = () => clock();

const entries = new Map<string, CacheEntry>();
const watchers = new Map<string, Set<Watcher>>();
const inflight = new Map<string, InFlight>();
/** Bumped by every invalidation, so an answer that was on its way during a change is stored as already stale. */
let epoch = 0;
const recent: Array<{ epoch: number; all: boolean } & Invalidation> = [];
let totalSize = 0;
let scope: string | null = null;

const overlaps = (a: readonly string[], b: readonly string[] | undefined) => !!b && a.some((tag) => b.includes(tag));
const matches = (target: { tags: readonly string[]; volatile: boolean }, change: Invalidation) =>
  overlaps(target.tags, change.tags) || (!!change.volatile && target.volatile);

const remove = (key: string) => {
  const entry = entries.get(key);
  if (!entry) return;
  totalSize -= entry.size;
  entries.delete(key);
};

const notifyKey = (key: string, reason: ChangeReason) => {
  for (const watcher of watchers.get(key) ?? []) watcher.listener(reason);
};

const prune = () => {
  const at = now();
  for (const [key, entry] of entries) if (at - entry.storedAt >= entry.keepFor) remove(key);
  // Map order is insertion order and `peek` re-inserts what it reads: the first keys are the least recently used.
  for (const key of entries.keys()) {
    if (entries.size <= MAX_ENTRIES && totalSize <= MAX_TOTAL_SIZE) break;
    remove(key);
  }
};

/** The kept answer for `key`, or `undefined` when there is none or it is older than its `keepFor`. */
export const peek = <T = unknown>(key: string): CacheEntry<T> | undefined => {
  const entry = entries.get(key);
  if (!entry) return undefined;
  if (now() - entry.storedAt >= entry.keepFor) {
    remove(key);
    return undefined;
  }
  entries.delete(key);
  entries.set(key, entry);
  return entry as CacheEntry<T>;
};

/** The kept answer without counting it as used (a view's first render reads it); `undefined` when none or too old. */
export const inspect = <T = unknown>(key: string): CacheEntry<T> | undefined => {
  const entry = entries.get(key);
  return entry && now() - entry.storedAt < entry.keepFor ? (entry as CacheEntry<T>) : undefined;
};

/** Keeps an answer. `stale` stores it as already stale (it was on its way while a change made its kind stale). */
export const put = <T>(key: string, value: T, meta: EntryMeta, stale = false): CacheEntry<T> => {
  remove(key);
  const size = meta.size ?? (typeof value === 'string' ? value.length : OBJECT_SIZE);
  const entry: CacheEntry<T> = { value, storedAt: now(), tags: meta.tags, volatile: meta.volatile, stale, keepFor: meta.keepFor, size };
  entries.set(key, entry);
  totalSize += size;
  prune();
  notifyKey(key, 'answer');
  return entry;
};

/**
 * One request per key at a time: a second caller while the first is on its way shares its answer. `run` receives
 * `changedSince()` — whether a change since the request started covers it (then the answer is stored as stale).
 */
export const dedupe = <T>(key: string, meta: Pick<EntryMeta, 'tags' | 'volatile'>, run: (changedSince: () => boolean) => Promise<T>): Promise<T> => {
  const existing = inflight.get(key);
  if (existing) return existing.promise as Promise<T>;
  const startEpoch = epoch;
  const changedSince = () => recent.some((change) => change.epoch > startEpoch && (change.all || matches(meta, change)));
  const record: InFlight = { promise: Promise.resolve(), startEpoch, tags: meta.tags, volatile: meta.volatile };
  const promise = run(changedSince).finally(() => {
    if (inflight.get(key) === record) inflight.delete(key);
  });
  record.promise = promise;
  inflight.set(key, record);
  return promise;
};

const remember = (change: Invalidation & { all?: boolean }) => {
  epoch += 1;
  recent.push({ epoch, all: !!change.all, tags: change.tags, volatile: change.volatile });
  if (recent.length > 100) recent.splice(0, recent.length - 100);
};

/** Marks what a change touched as stale, forgets requests on their way for it, and tells the views watching it. */
export const invalidate = (change: Invalidation): void => {
  if (!change.volatile && !change.tags?.length) return;
  remember(change);
  const touched = new Set<string>();
  for (const [key, entry] of entries) {
    if (!entry.stale && matches(entry, change)) {
      entries.set(key, { ...entry, stale: true });
      touched.add(key);
    }
  }
  for (const [key, record] of inflight) if (matches(record, change)) inflight.delete(key);
  for (const [key, set] of watchers) {
    for (const watcher of set) if (touched.has(key) || matches(watcher, change)) watcher.listener('stale');
  }
};

/** Marks one answer stale (a view's *Refresh*). */
export const invalidateKey = (key: string): void => {
  const entry = entries.get(key);
  inflight.delete(key);
  if (entry && !entry.stale) entries.set(key, { ...entry, stale: true });
  notifyKey(key, 'stale');
};

/** Forgets everything (sign-out, another clinic or person, the development clock moved). */
export const clear = (): void => {
  remember({ all: true });
  entries.clear();
  inflight.clear();
  totalSize = 0;
  for (const set of watchers.values()) for (const watcher of set) watcher.listener('cleared');
};

/**
 * The signed-in clinic and person the answers belong to. A different value forgets every answer first — together with
 * the scope inside each key this guarantees an answer is never shown to another clinic or person.
 */
export const enterScope = (next: string): void => {
  if (scope !== null && scope !== next) clear();
  scope = next;
};
export const currentScope = (): string | null => scope;

/**
 * Watches one key (its answer arriving or turning stale) and the changes matching `tags` / `volatile` — even before the key
 * holds anything, so a view whose policy keeps nothing still hears about a change. Returns the unsubscribe.
 */
export const watch = (key: string, meta: Pick<EntryMeta, 'tags' | 'volatile'>, listener: (reason: ChangeReason) => void): (() => void) => {
  const watcher: Watcher = { tags: meta.tags, volatile: meta.volatile, listener };
  let set = watchers.get(key);
  if (!set) {
    set = new Set();
    watchers.set(key, set);
  }
  set.add(watcher);
  return () => {
    const current = watchers.get(key);
    current?.delete(watcher);
    if (current && current.size === 0) watchers.delete(key);
  };
};

/** For the developer console and tests: how many answers are kept and their total size. */
export const cacheStats = () => ({ entries: entries.size, size: totalSize, inflight: inflight.size, watched: watchers.size });

/** Tests: forget everything including the scope, and keep the real clock. */
export const resetCacheForTests = (): void => {
  clear();
  watchers.clear();
  recent.length = 0;
  scope = null;
  setCacheClock();
};
