/**
 * 031 (MVP v1.26 §26 G15, research R5): solves the public API's proof-of-work puzzle in the browser — tries numbers until
 * `sha256(salt + n)` equals the published challenge. Web Crypto only; yields to the page every few thousand tries so the
 * form stays responsive. Shared by the public site's forms and the clinic app's sign-up and invitation pages.
 */
export interface PowChallenge {
  id: string;
  algorithm: 'SHA-256';
  salt: string;
  challenge: string;
  max_number: number;
  expires_at: number;
  signature: string;
}

export interface PowSolution extends Omit<PowChallenge, 'algorithm'> {
  number: number;
}

const encoder = new TextEncoder();

const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** The solution to send with a public write, or `null` when no number up to `max_number` fits (or it was aborted). */
export const solveChallenge = async (challenge: PowChallenge, options: { signal?: AbortSignal; batch?: number } = {}): Promise<PowSolution | null> => {
  const batch = options.batch ?? 2000;
  for (let n = 0; n <= challenge.max_number; n += 1) {
    if (options.signal?.aborted) return null;
    const digest = hex(await crypto.subtle.digest('SHA-256', encoder.encode(`${challenge.salt}${n}`)));
    if (digest === challenge.challenge) {
      const { algorithm: _algorithm, ...rest } = challenge;
      return { ...rest, number: n };
    }
    if (n > 0 && n % batch === 0) await pause();
  }
  return null;
};
