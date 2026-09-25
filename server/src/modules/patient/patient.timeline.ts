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
  title_params?: Record<string, string | number>;
  status?: string | null;
  description?: string | null;
  /** Who acted, when known. */
  actor?: { id: string; name: string } | null;
  ref: { entity_type: string; id: string };
}

/** 012-documents research R14: the viewer making the request, for sources that filter per-viewer (privacy). */
export interface TimelineViewer {
  id: string;
  permissions: Set<string>;
}

export interface TimelineSource {
  type: string;
  load: (patientId: string, organizationId: string, viewer?: TimelineViewer) => Promise<TimelineItem[]>;
  /** 011 research R13 (FR-023): source is skipped for callers without this grant (`resource:action`). */
  permission?: string;
}

const sources = new Map<string, TimelineSource>();

export const registerTimelineSource = (source: TimelineSource) => {
  sources.set(source.type, source);
};

const visible = (source: TimelineSource, permissions?: Set<string>) => !source.permission || !permissions || permissions.has(source.permission);

export const timelineTypes = (permissions?: Set<string>) => [...sources.values()].filter((s) => visible(s, permissions)).map((s) => s.type);

export const loadTimeline = async (
  patientId: string,
  organizationId: string,
  types?: string[],
  permissions?: Set<string>,
  viewer?: TimelineViewer
) => {
  const selected = [...sources.values()].filter((s) => visible(s, permissions) && (!types || types.length === 0 || types.includes(s.type)));
  const batches = await Promise.all(selected.map((s) => s.load(patientId, organizationId, viewer)));
  return batches.flat().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
};
