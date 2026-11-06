import { useEffect, useState } from 'react';
import * as coverageApi from '../../api/coverage';
import * as patientsApi from '../../api/patients';

/**
 * 064 (MVP v1.63.10 §9 rule 16, data-model.md): the optional reads of the visit's top cards. Each has its own state so a
 * slow or failed read never hides the others, and a failure is never confused with a successful empty answer:
 * `ready` with `value: null` (coverage) is *Cash*; `error` is *unavailable* and shows no file type at all.
 */
export type ReadState<T> =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; value: T };

interface Settled<T> {
  /** The read this answer belongs to (patient, visit and attempt) - an answer for another one is never shown. */
  key: string;
  result: { ok: true; value: T } | { ok: false };
}

/** One keyed read: `idle` without a key, `loading` until the answer for the current key arrives; stale answers are dropped. */
function useKeyedRead<T>(key: string | null, read: () => Promise<T>): [ReadState<T>, () => void] {
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const current = key === null ? null : `${key}#${attempt}`;

  useEffect(() => {
    if (current === null) return;
    let live = true;
    read()
      .then((value) => live && setSettled({ key: current, result: { ok: true, value } }))
      .catch(() => live && setSettled({ key: current, result: { ok: false } }));
    return () => {
      live = false;
    };
    // `read` is rebuilt on every render; the key names what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  let state: ReadState<T> = { status: 'idle' };
  if (current !== null) {
    if (!settled || settled.key !== current) state = { status: 'loading' };
    else if (settled.result.ok) state = { status: 'ready', value: settled.result.value };
    else state = { status: 'error' };
  }
  return [state, () => setAttempt((n) => n + 1)];
}

export interface VisitContext {
  /** The patient's stored photo address (`null` = none), once the patient read answers. */
  photo: ReadState<string | null>;
  /** The patient's current coverage (`null` = cash). */
  coverage: ReadState<coverageApi.Coverage | null>;
  retryCoverage: () => void;
}

/**
 * Reads the photo address and the current coverage of the visit's patient - only with Patients Read (`enabled`), and again
 * for another patient or visit. Without the grant nothing is requested.
 */
export function useVisitContext(patientId: string, visitId: string, enabled: boolean): VisitContext {
  const key = enabled ? `${patientId}:${visitId}` : null;
  const [photo] = useKeyedRead<string | null>(key, async () => (await patientsApi.get(patientId)).photo_url ?? null);
  const [coverage, retryCoverage] = useKeyedRead<coverageApi.Coverage | null>(key, () => coverageApi.get(patientId));
  return { photo, coverage, retryCoverage };
}
