/**
 * 079: the shapes the rate limiter's callers use. They live in their own module so the two implementations and the facade can share them without importing each
 * other (and so importing the types never pulls in a Redis client or a database client).
 */
export interface RateLimitResult {
  /** This hit is within the limit. */
  allowed: boolean;
  /** Hits left in the current window (0 once the limit is reached). */
  remaining: number;
}

export interface WindowResult extends RateLimitResult {
  /** Seconds until the current window resets (0 when the key has no window yet - the first hit). */
  resetSeconds: number;
}
