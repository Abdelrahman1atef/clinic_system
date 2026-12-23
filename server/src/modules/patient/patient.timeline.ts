import { compareTimeline, encodeCursor, isAfterCursor, type TimelinePage } from '../../shared/timeline-page';

export type { TimelineCursor, TimelinePage } from '../../shared/timeline-page';

/**
 * Spec §7 "Unified Patient Timeline": every module that produces patient history registers a source
 * here (appointments and the audit trail now; encounters, treatment plans, documents, payments and
 * messages as they ship). Titles are translation keys so the client renders them in either language.
 */
export interface TimelineItem {
  id: string;
  type: string;
  /** ISO timestamp used for ordering (newest first). */
  date: string;
  title_key: string;
  title_params?: Record<string, string | number | null>;
  status?: string | null;
  description?: string | null;
  /** Who acted, when known. */
  actor?: { id: string; name: string } | null;
  /** 046 (MVP v1.44 §9 rule 25): a completed visit reopened later — *Edited after completion*, by whom and when. */
  edited?: { at: string; by: { id: string; name: string } | null } | null;
  /** #538: a visit closed with nothing recorded — when, and why. */
  closed_empty?: { at: string; reason: string } | null;
  ref: { entity_type: string; id: string };
}

/** 012-documents research R14: the viewer making the request, for sources that filter per-viewer (privacy). */
export interface TimelineViewer {
  id: string;
  permissions: Set<string>;
}

export interface TimelineSource {
  type: string;
  /**
   * 021 research R5 (MVP v1.16 §7 rule 11): one page — the items after `page.before`, newest first, at most
   * `page.limit` of them (the `before*` builders of `shared/timeline-page.ts` turn the cursor into a bound).
   */
  load: (patientId: string, organizationId: string, viewer: TimelineViewer | undefined, page: TimelinePage) => Promise<TimelineItem[]>;
  /** 011 research R13 (FR-023): source is skipped for callers without this grant (`resource:action`). */
  permission?: string;
}

const sources = new Map<string, TimelineSource>();

export const registerTimelineSource = (source: TimelineSource) => {
  sources.set(source.type, source);
};

const visible = (source: TimelineSource, permissions?: Set<string>) => !source.permission || !permissions || permissions.has(source.permission);

export const timelineTypes = (permissions?: Set<string>) => [...sources.values()].filter((s) => visible(s, permissions)).map((s) => s.type);

/**
 * One page of the merged timeline. Each selected source returns its first `limit + 1` items after the cursor; the
 * merge keeps the first `limit` and gives the next cursor only when more remain (MVP v1.16 §7 rule 11).
 */
export const loadTimeline = async (
  patientId: string,
  organizationId: string,
  page: TimelinePage,
  types?: string[],
  permissions?: Set<string>,
  viewer?: TimelineViewer
): Promise<{ items: TimelineItem[]; next_cursor: string | null }> => {
  const selected = [...sources.values()].filter((s) => visible(s, permissions) && (!types || types.length === 0 || types.includes(s.type)));
  const fetch: TimelinePage = { before: page.before, limit: page.limit + 1 };
  const batches = await Promise.all(selected.map((s) => s.load(patientId, organizationId, viewer, fetch)));
  const { before } = page;
  const merged = batches
    .flat()
    .filter((item) => !before || isAfterCursor(item, before))
    .sort(compareTimeline);
  const items = merged.slice(0, page.limit);
  const last = items[items.length - 1];
  return { items, next_cursor: merged.length > page.limit && last ? encodeCursor(last) : null };
};
