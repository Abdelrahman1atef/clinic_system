/**
 * 026 (R13, FR-018): formats an 8-character request reference for display — `'7F3KQ92M'` → `'7F3K-Q92M'`.
 * Anything that is not exactly 8 characters is returned unchanged (never guess at a shape the server did not send).
 */
export const formatReference = (reference: string): string =>
  reference.length === 8 ? `${reference.slice(0, 4)}-${reference.slice(4)}` : reference;
