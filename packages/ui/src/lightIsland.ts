/**
 * 030 (MVP v1.25 §3 T4, research R8): a light island keeps its light colours inside a dark page — clinical charts,
 * report charts, QR codes. Spread `LIGHT_ISLAND` on the island's root and add `lightIslandClassName`: its own light
 * surface sets it apart from a dark page (FR-020) and matches the white card it sits on in the light theme, so the light
 * look does not change. In print every element is light anyway.
 */
export const LIGHT_ISLAND = { 'data-theme': 'light' } as const;

export const lightIslandClassName = 'light-island rounded-md bg-surface text-text';
