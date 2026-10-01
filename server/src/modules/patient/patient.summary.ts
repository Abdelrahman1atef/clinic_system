import { logger } from '../../config/logger';

/**
 * 021 research R4 (MVP v1.16 §7 rule 8): the patient hub's summary is assembled from sources that the modules
 * owning the data register here — the same plugin seam as `registerTimelineSource`, so the patient module imports
 * no clinical module. Each source answers one key of `GET /patients/:id/summary`.
 */
export interface SummaryViewer {
  id: string;
  /** The caller's effective grants as `resource:action`. */
  permissions: Set<string>;
}

export interface SummarySource {
  /** The key of the response this source fills (e.g. `recent_encounters`). */
  key: string;
  /** The source is skipped — its key left out of the response — for callers without this grant (`resource:action`). */
  permission?: string;
  /** `null`/`undefined` = nothing to show. Own-scope and privacy rules are the source's to apply, per viewer. */
  load: (patientId: string, organizationId: string, viewer: SummaryViewer) => Promise<unknown> | unknown;
}

const sources = new Map<string, SummarySource>();

export const registerSummarySource = (source: SummarySource) => {
  sources.set(source.key, source);
};

const visible = (source: SummarySource, permissions: Set<string>) => !source.permission || permissions.has(source.permission);

/** The keys a caller with these grants receives. */
export const summaryKeys = (permissions: Set<string>) => [...sources.values()].filter((s) => visible(s, permissions)).map((s) => s.key);

/**
 * Runs every source the viewer may read, in parallel. A key is absent when the viewer lacks its grant and `null`
 * when there is nothing to show or the source failed — a failure is logged and never fails the whole summary.
 */
export const buildSummary = async (patientId: string, organizationId: string, viewer: SummaryViewer): Promise<Record<string, unknown>> => {
  const selected = [...sources.values()].filter((s) => visible(s, viewer.permissions));
  const values = await Promise.all(
    selected.map(async (source) => {
      try {
        return (await source.load(patientId, organizationId, viewer)) ?? null;
      } catch (error) {
        logger.error('patient-summary source failed', { key: source.key, patient_id: patientId, error });
        return null;
      }
    })
  );
  return Object.fromEntries(selected.map((source, i) => [source.key, values[i]]));
};
