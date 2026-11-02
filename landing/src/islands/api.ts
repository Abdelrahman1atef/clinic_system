import { solveChallenge, type PowChallenge, type PowSolution } from '@clinic/ui/pow';
import { baseOf } from './base';

/**
 * 031 (contracts/public-api.md): the site's calls to `/api/public` — the bot check solved in the background, envelope
 * answers read into a small result the forms can show (never the submitted values, which the API does not echo).
 */
export type SubmitResult =
  | { ok: true; status: string }
  | { ok: false; kind: 'validation'; fields: Record<string, string> }
  | { ok: false; kind: 'rate_limited' | 'offline' | 'challenge' | 'server' };

export const getChallenge = async (apiBase: string): Promise<PowChallenge> => {
  const res = await fetch(`${baseOf(apiBase)}/api/public/challenge`);
  if (!res.ok) throw new Error(`challenge ${res.status}`);
  return (await res.json()).data as PowChallenge;
};

/** A solved puzzle for the next write (about a second of work in the background). */
export const solvedPow = async (apiBase: string, signal?: AbortSignal): Promise<PowSolution | null> => solveChallenge(await getChallenge(apiBase), { signal });

export const postPublic = async (apiBase: string, route: string, body: object, lang: string): Promise<SubmitResult> => {
  let res: Response;
  try {
    res = await fetch(`${baseOf(apiBase)}/api/public/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept-Language': lang },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, kind: 'offline' };
  }
  const json = (await res.json().catch(() => ({}))) as { data?: { status?: string }; error?: Array<{ field: string; message: string }> };
  if (res.ok) return { ok: true, status: json.data?.status ?? 'received' };
  if (res.status === 429) return { ok: false, kind: 'rate_limited' };
  if (res.status === 400 && Array.isArray(json.error)) {
    if (json.error.some((e) => e.field === 'pow')) return { ok: false, kind: 'challenge' };
    return { ok: false, kind: 'validation', fields: Object.fromEntries(json.error.map((e) => [e.field, e.message])) };
  }
  return { ok: false, kind: 'server' };
};

/** utm_* from the address and the first page seen, for attribution (no personal data). */
export const attribution = () => {
  if (typeof window === 'undefined') return {};
  const params = new URL(window.location.href).searchParams;
  const utm = Object.fromEntries(['source', 'medium', 'campaign', 'term', 'content'].map((k) => [k, params.get(`utm_${k}`)]).filter(([, v]) => v));
  let firstPath = window.location.pathname;
  try {
    firstPath = sessionStorage.getItem('clinic-site.first-path') ?? firstPath;
    sessionStorage.setItem('clinic-site.first-path', firstPath);
  } catch {
    // keep the current path
  }
  return { utm, first_touch: { path: firstPath, specialty: params.get('s') ?? undefined } };
};
