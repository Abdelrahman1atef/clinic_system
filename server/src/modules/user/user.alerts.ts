import { logger } from '../../config/logger';
import { runAsOrganization } from '../../shared/request-context';

/**
 * 021 research R32 (MVP v1.16 §6 rule 12): the top bar's bell. Alerts are worked out from existing data each time
 * they are read — nothing is stored (stored notifications are §13's). The modules that own the data register a
 * source here, the same plugin seam as the hub's summary sources, so the user module imports none of them:
 * `waiting` (appointment module), `follow_up_due` (encounter module); 021 US19 adds `coverage_expired` /
 * `coverage_expiring` and US11 `recall_due`.
 */
export type AlertSeverity = 'info' | 'warning' | 'danger';

export interface AlertItem {
  kind: string;
  severity: AlertSeverity;
  /** A client locale key (`alerts.*`); `params` fill it (names in English and Arabic, dates as `YYYY-MM-DD`). */
  title_key: string;
  params: Record<string, string | number | null>;
  /** Where the alert leads in the client (its source), e.g. `/today` or `/encounters/:id`. */
  link: string;
  /** 028 US14: an item that carries its own text, already written in the reader's language (announcements). */
  id?: string;
  title?: string;
  body?: string;
  dismissible?: boolean;
}

export interface AlertViewer {
  id: string;
  organization_id: string;
  branch_id: string;
  is_provider: boolean;
  /** The caller's effective grants as `resource:action`. */
  permissions: Set<string>;
  /** The scope of each grant; a missing entry reads as `all`. */
  scopes: Record<string, string>;
  /** The organisation's calendar day, `YYYY-MM-DD`. */
  today: string;
  /** 028 US14: the reader's language (the request's) and role slugs, for sources that write their own text or audience. */
  language?: 'en' | 'ar';
  roles?: string[];
}

export interface AlertSource {
  kind: string;
  /** The source is skipped for callers without this grant; a list is any-of. */
  permission?: string | readonly string[];
  /** Only providers receive it (patients waiting *for me*). */
  providersOnly?: boolean;
  /** Own-scope and privacy rules are the source's to apply, per viewer. */
  load: (viewer: AlertViewer) => Promise<AlertItem[]>;
}

/** The bell lists at most this many; `count` is the full number. */
export const MAX_ALERTS = 50;

const SEVERITY_RANK: Record<AlertSeverity, number> = { danger: 0, warning: 1, info: 2 };

const sources = new Map<string, AlertSource>();

/** Adds (or replaces, by `kind`) a source. Returns a function that removes it again. */
export const registerAlertSource = (source: AlertSource): (() => void) => {
  sources.set(source.kind, source);
  return () => {
    if (sources.get(source.kind) === source) sources.delete(source.kind);
  };
};

/** The scope the viewer holds a grant with — `own` narrows a source to the viewer's own records (§20 note a). */
export const alertScopeOf = (viewer: AlertViewer, permission: string) => viewer.scopes[permission] ?? 'all';

const visible = (source: AlertSource, viewer: AlertViewer) =>
  (!source.providersOnly || viewer.is_provider) &&
  (!source.permission || (typeof source.permission === 'string' ? viewer.permissions.has(source.permission) : source.permission.some((p) => viewer.permissions.has(p))));

/**
 * Runs every source the viewer may read, in parallel; the most urgent come first (danger, warning, info), each
 * source's own order kept. A failing source is logged and left out — it never fails the bell.
 */
const buildAlertsIn = async (viewer: AlertViewer): Promise<{ count: number; items: AlertItem[] }> => {
  const selected = [...sources.values()].filter((source) => visible(source, viewer));
  const lists = await Promise.all(
    selected.map(async (source) => {
      try {
        return await source.load(viewer);
      } catch (error) {
        logger.error('alert source failed', { kind: source.kind, user_id: viewer.id, error });
        return [];
      }
    })
  );
  const items = lists
    .flat()
    .map((item, index) => ({ item, index }))
    .sort((a, b) => SEVERITY_RANK[a.item.severity] - SEVERITY_RANK[b.item.severity] || a.index - b.index)
    .map(({ item }) => item);
  return { count: items.length, items: items.slice(0, MAX_ALERTS) };
};

/** 028: the bell is built as the viewer's organisation (row-level security). */
export const buildAlerts = (viewer: AlertViewer): Promise<{ count: number; items: AlertItem[] }> =>
  runAsOrganization(viewer.organization_id, () => buildAlertsIn(viewer));
