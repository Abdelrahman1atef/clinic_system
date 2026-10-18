/**
 * 030 (MVP v1.25 §3 T4, research R8): a light island keeps its light colours inside a dark page — clinical charts,
 * report charts, QR codes. Spread `LIGHT_ISLAND` on the island's root and add `lightIslandClassName` so its edge stays
 * visible on a dark surface (FR-020). In print every element is light anyway.
 */
export const LIGHT_ISLAND = { 'data-theme': 'light' } as const;

export const lightIslandClassName = 'light-island rounded-md border border-border bg-surface text-text';
