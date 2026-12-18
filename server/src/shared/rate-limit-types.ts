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

/**
 * What both implementations provide. It lives here rather than beside one of them so that neither the facade nor the other implementation imports anything from the
 * other's module - a type import is still an edge, and `bypass-transitive.test.ts` counts edges as well as symbols.
 */
export interface LimiterStore {
  hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>;
  hitWindow(key: string, limit: number, windowSeconds: number): Promise<WindowResult>;
  peekWindow(key: string, limit: number): Promise<WindowResult>;
  releaseWindow(key: string): Promise<void>;
  sweepExpired(limit: number): Promise<number>;
  readonly kind: 'redis' | 'postgres';
}
