import { logger } from '../../config/logger';
import type { SummaryViewer } from './patient.summary';

/**
 * 021 research R6 (MVP v1.16 §7 rule 10): everything recorded about one tooth, gathered from sources that the
 * modules owning the data register here (dental, encounter, treatment-plan, perio, document) — the same plugin seam
 * as the summary and the timeline, so no clinical module is imported by the patient module.
 */
export interface ToothHistoryEntry {
  /** `status`, `conditions`, `procedures`, `findings`, `plans`, `perio`, `documents` — the `kinds` filter values. */
  kind: string;
  /** ISO timestamp used for ordering (newest first). */
  occurred_at: string;
  /** Where the entry comes from, so the client can link to it (visit number, plan, exam, document). */
  source: { type: string; id: string; number?: string | null };
  /** Perio entries only: the change since the tooth's reading in the exam before (§7 rule 10); null for the first. */
  trend?: 'improved' | 'stable' | 'worse' | null;
  /** Always carries `tooth_number` — the tooth the record is about (a primary tooth's records show in its successor's history). */
  data: Record<string, unknown> & { tooth_number: number };
}

export type ToothHistoryViewer = SummaryViewer;

export interface ToothHistorySource {
  /** Unique per source (a module may register several). */
  key: string;
  /** Every kind this source can produce; it is not loaded when none of them is asked for. */
  kinds: readonly string[];
  /** The source is skipped, silently, for callers without this grant (`resource:action`). */
  permission?: string;
  /** `kinds` is the caller's filter (undefined = every kind) so a source can skip the queries it does not need. */
  load: (
    patientId: string,
    organizationId: string,
    toothNumber: number,
    viewer: ToothHistoryViewer,
    kinds?: readonly string[]
  ) => Promise<ToothHistoryEntry[]>;
}

const sources = new Map<string, ToothHistorySource>();

export const registerToothHistorySource = (source: ToothHistorySource) => {
  sources.set(source.key, source);
};

const visible = (source: ToothHistorySource, permissions: Set<string>) => !source.permission || permissions.has(source.permission);

/** The kinds a caller with these grants can receive. */
export const toothHistoryKinds = (permissions: Set<string>) => [
  ...new Set([...sources.values()].filter((s) => visible(s, permissions)).flatMap((s) => s.kinds)),
];

/**
 * Runs, in parallel, every source the viewer may read that produces an asked kind, and merges the entries newest
 * first. A failing source is logged and contributes nothing — it never fails the whole history.
 */
export const buildToothHistory = async (
  patientId: string,
  organizationId: string,
  toothNumber: number,
  viewer: ToothHistoryViewer,
  kinds?: readonly string[]
): Promise<ToothHistoryEntry[]> => {
  const wanted = kinds && kinds.length > 0 ? kinds : undefined;
  const selected = [...sources.values()].filter((s) => visible(s, viewer.permissions) && (!wanted || s.kinds.some((k) => wanted.includes(k))));
  const batches = await Promise.all(
    selected.map(async (source) => {
      try {
        return await source.load(patientId, organizationId, toothNumber, viewer, wanted);
      } catch (error) {
        logger.error('tooth-history source failed', { key: source.key, patient_id: patientId, tooth_number: toothNumber, error });
        return [];
      }
    })
  );
  return batches
    .flat()
    .filter((entry) => !wanted || wanted.includes(entry.kind))
    .sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : a.occurred_at > b.occurred_at ? -1 : 0));
};
