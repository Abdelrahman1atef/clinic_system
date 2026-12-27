import api from './client';

/**
 * T071-02 (079 WP-05): what the backup container recorded about its runs, read by the clinic's own data screen. `health` is decided by the
 * server (`backup.service.ts`), not here: the screen shows a verdict, it does not invent one from an age.
 */
export type BackupHealth = 'ok' | 'late' | 'failing' | 'unknown';

/**
 * T092: what the local recovery service published about itself. Four states, and the difference between them is the point: "there is no service on this
 * machine", "there is one and it has not published anything yet", "its status cannot be read" and "here it is" are different sentences, and only the
 * last of them is about the backups.
 */
export type LocalServiceState = 'ok' | 'not-installed' | 'not-started' | 'unreadable';

/** What a run covered, written at backup time by the run itself. Never derived from a document count. */
export type AttemptScope = 'database_only' | 'database_and_documents' | 'unknown';

export interface ServiceAttempt {
  attempt_id: string;
  scope: AttemptScope;
  /** The destination this run wrote to, which after a change is not the destination in force. */
  target: string | null;
  started_at: string;
  finished_at: string;
  outcome: 'success' | 'failed' | 'timed-out' | 'stopped-by-service';
  reason: string | null;
  detail: string | null;
  documents: number;
  duration_seconds: number;
}

export interface ServiceStatus {
  written_at: string;
  verdict: 'ok' | 'late' | 'failing' | 'blocked' | 'stalled' | 'never-run' | 'unreadable' | 'not-configured';
  reasons: string[];
  service: { started_at: string | null; last_tick_at: string | null; account: string | null };
  /**
   * #749: `same_device` is the setup's own answer - the destination is on the clinic data's disk and its operator accepted what such a copy survives.
   * The server publishes it (`ProductStatus.settings`), and the card says the same sentence beside the destination. Optional, because a status document
   * written before the field existed is still a status this screen has to render.
   */
  settings: { path: string | null; source: 'config.json' | 'env' | 'none'; updated_at: string | null; error: string | null; same_device?: boolean };
  last_attempt: ServiceAttempt | null;
  last_success: ServiceAttempt | null;
  last_failure: ServiceAttempt | null;
  next_due_at: string | null;
  requests: { pending: number; expired: number; last: { request_id: string; operation: string; state: string; reason: string | null; decided_at: string } | null };
}

export interface LocalServiceView {
  state: LocalServiceState;
  configured: boolean;
  installed: boolean;
  status: ServiceStatus | null;
  error: string | null;
}

export interface BackupStatus {
  health: BackupHealth;
  last_success: { finished_at: string; age_seconds: number; target_kind: string } | null;
  last_failure: { finished_at: string; age_seconds: number; reason: string; detail: string | null } | null;
  runs_recorded: number;
  expected_interval_hours: number;
  stale_after_hours: number;
  /** T036-02: how much data a restore right now would lose, the target it is measured against, and whether it is inside it. */
  rpo_seconds: number | null;
  rpo_target_seconds: number;
  rpo_within_target: boolean | null;
  clock_skew: boolean;
  /** T092: the local service's own answer, reported beside the run rows and never merged with them. */
  local?: LocalServiceView;
  /** T092 (#600): the restore in flight, or the last one this installation ran - with who asked, from which backup, and what is left to do. */
  restore?: RestoreView | null;
}

export interface RestoreView {
  restore_id: string;
  artifact: string;
  point_in_time: string;
  operator: string;
  reason: string;
  started_at: string;
  finished_at: string | null;
  phase: 'staging' | 'verified' | 'swapping' | 'swapped' | 'verifying' | 'completed' | 'rolled-back' | 'failed';
  outcome: 'completed' | 'rolled-back' | 'failed' | null;
  reason_code: string | null;
  detail: string | null;
  next_step: string | null;
  aside_database: string;
  aside_uploads_dir: string;
  /** Set when a rollback left the clinic's own documents aside: the database is back and the documents are not (#905). */
  documents_left_aside: string | null;
  documents_since_backup: number | null;
  api_ready: boolean | null;
  /** T092, owner decision 2026-12-26: a backup of the data as it was taken before the swap, and what came of it. */
  pre_restore_backup: { attempt_id: string; outcome: string; reason: string | null; detail: string | null; started_at: string; finished_at: string | null } | null;
  space: {
    database_required_bytes: number | null;
    database_free_bytes: number | null;
    database_path: string | null;
    documents_required_bytes: number | null;
    documents_free_bytes: number | null;
    documents_path: string | null;
    sufficient: boolean | null;
  } | null;
  in_progress: boolean;
}

/**
 * A status readout must never hang the screen that shows it. Without a deadline, a request the server never answers leaves the card on a skeleton
 * for as long as the tab is open - and an owner reads that as "still loading", not as "broken". Eight seconds is long enough for a cold API and
 * short enough that they see the failure while they are still looking at it.
 */
export const STATUS_TIMEOUT_MS = 8000;

/**
 * T092: asking the service for something. The answer is that the request was published, not that anything changed: the service validates the destination
 * and writes its own settings, and until it does, the screen shows the change as requested.
 */
export const changeDestination = async (target: string): Promise<{ request_id: string; state: 'requested' }> =>
  (await api.put<{ request_id: string; state: 'requested' }>('/backups/destination', { target })).data;

export const runNow = async (): Promise<{ request_id: string; state: 'requested' }> =>
  (await api.post<{ request_id: string; state: 'requested' }>('/backups/run', {})).data;

/**
 * T092 (#600): the backups a restore may be started from. The server composes this from the backup service's published index; the screen never reads a
 * disk, a manifest or a key.
 */
export interface RestoreCandidate {
  artifact: string;
  kind: 'hourly' | 'daily';
  taken_at: string;
  age_seconds: number;
  scope: AttemptScope;
  documents: number | null;
  bytes: number;
  manifest: boolean;
}

export interface RestoreOptions {
  service: 'ok' | 'not-installed' | 'not-published' | 'unreadable';
  error: string | null;
  target: string | null;
  truncated: boolean;
  /** Empty when a restore could start now. */
  blockers: string[];
  backups: RestoreCandidate[];
}

/** The facts a person must have seen, and the token that proves it. */
export interface RestorePreview {
  backup: RestoreCandidate;
  blockers: string[];
  confirmation: { token: string; phrase: string; expires_at: string };
}

export const getRestoreOptions = async (): Promise<RestoreOptions> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STATUS_TIMEOUT_MS);
  try {
    return (await api.get<RestoreOptions>('/backups/restore', { signal: controller.signal })).data;
  } finally {
    clearTimeout(timer);
  }
};

export const previewRestore = async (artifact: string): Promise<RestorePreview> =>
  (await api.post<RestorePreview>('/backups/restore/preview', { artifact })).data;

export const startRestore = async (input: { artifact: string; token: string; phrase: string; reason: string }): Promise<{ request_id: string; state: 'requested' }> =>
  (await api.post<{ request_id: string; state: 'requested' }>('/backups/restore', input)).data;

export const getStatus = async (): Promise<BackupStatus> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STATUS_TIMEOUT_MS);
  try {
    return (await api.get<BackupStatus>('/backups/status', { signal: controller.signal })).data;
  } finally {
    clearTimeout(timer);
  }
};
