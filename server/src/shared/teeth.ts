/**
 * Spec §10 dental numbering: permanent teeth in Universal 1–32 (FDI 18…11, 21…28, 38…31, 41…48);
 * deciduous teeth stored as FDI 51–55, 61–65, 71–75, 81–85 (Universal labels A–T — see
 * docs/mvp-specification-v1.md §10 Dental-Specific Constants, v1.1). Research R4.
 */

export type Dentition = 'permanent' | 'deciduous';
export type Arch = 'upper' | 'lower';
export type ToothType = 'incisor' | 'canine' | 'premolar' | 'molar';

export interface ToothInfo {
  number: number;
  dentition: Dentition;
  arch: Arch;
  type: ToothType;
  universal_label: string;
  fdi: number;
  order: number;
}

const permanentTypeByDistance = (d: number): ToothType => (d <= 2 ? 'incisor' : d === 3 ? 'canine' : d <= 5 ? 'premolar' : 'molar');
const deciduousTypeByPosition = (p: number): ToothType => (p <= 2 ? 'incisor' : p === 3 ? 'canine' : 'molar');

const buildPermanentTooth = (n: number): ToothInfo => {
  let fdi: number;
  let distance: number;
  let arch: Arch;
  if (n <= 8) {
    fdi = 19 - n;
    distance = 9 - n;
    arch = 'upper';
  } else if (n <= 16) {
    fdi = n + 12;
    distance = n - 8;
    arch = 'upper';
  } else if (n <= 24) {
    fdi = 55 - n;
    distance = 25 - n;
    arch = 'lower';
  } else {
    fdi = n + 16;
    distance = n - 24;
    arch = 'lower';
  }
  return {
    number: n,
    dentition: 'permanent',
    arch,
    type: permanentTypeByDistance(distance),
    universal_label: String(n),
    fdi,
    order: n,
  };
};

export const PERMANENT_TEETH: readonly ToothInfo[] = Array.from({ length: 32 }, (_, i) => buildPermanentTooth(i + 1));

/** Universal letters A–J (upper right→left) map to FDI 55,54,53,52,51,61,62,63,64,65;
 * K–T (lower left→right) map to FDI 75,74,73,72,71,81,82,83,84,85. */
const DECIDUOUS_LABELS: readonly [string, number][] = [
  ['A', 55], ['B', 54], ['C', 53], ['D', 52], ['E', 51],
  ['F', 61], ['G', 62], ['H', 63], ['I', 64], ['J', 65],
  ['K', 75], ['L', 74], ['M', 73], ['N', 72], ['O', 71],
  ['P', 81], ['Q', 82], ['R', 83], ['S', 84], ['T', 85],
];

const buildDeciduousTooth = (label: string, fdi: number, order: number): ToothInfo => {
  const position = fdi % 10;
  const quadrant = Math.floor(fdi / 10);
  return {
    number: fdi,
    dentition: 'deciduous',
    arch: quadrant === 5 || quadrant === 6 ? 'upper' : 'lower',
    type: deciduousTypeByPosition(position),
    universal_label: label,
    fdi,
    order,
  };
};

export const DECIDUOUS_TEETH: readonly ToothInfo[] = DECIDUOUS_LABELS.map(([label, fdi], i) => buildDeciduousTooth(label, fdi, i + 1));

export const TEETH: ReadonlyMap<number, ToothInfo> = new Map(
  [...PERMANENT_TEETH, ...DECIDUOUS_TEETH].map((tooth) => [tooth.number, tooth]),
);

export const TOOTH_SURFACES = ['M', 'O', 'D', 'B', 'L', 'I'] as const;
export type ToothSurface = (typeof TOOTH_SURFACES)[number];

export const isValidToothNumber = (n: number): boolean => TEETH.has(n);

const BY_FDI: ReadonlyMap<number, ToothInfo> = new Map([...TEETH.values()].map((tooth) => [tooth.fdi, tooth]));

/**
 * 021 (MVP v1.16 §7 rule 10, §21 hub edge case 4): a primary tooth and its permanent successor occupy the same site —
 * FDI quadrant 5–8 position 1–5 above quadrant 1–4 at the same position (55 → 15 = Universal 4). Returns the other
 * tooth of the site, or null (permanent molars have no predecessor; a number that is not a tooth has no site).
 */
export const siteCounterpart = (n: number): number | null => {
  const tooth = TEETH.get(n);
  if (!tooth) return null;
  const quadrant = Math.floor(tooth.fdi / 10);
  const position = tooth.fdi % 10;
  if (position > 5) return null;
  const fdi = (tooth.dentition === 'deciduous' ? quadrant - 4 : quadrant + 4) * 10 + position;
  return BY_FDI.get(fdi)?.number ?? null;
};

/** The stored numbers whose records make up one tooth's history: the tooth first, then its counterpart (if any). */
export const toothSiteNumbers = (n: number): number[] => {
  if (!TEETH.has(n)) return [];
  const other = siteCounterpart(n);
  return other == null ? [n] : [n, other];
};

export const surfacesFor = (n: number): ToothSurface[] => {
  const tooth = TEETH.get(n);
  if (!tooth) return [];
  const surfaces: ToothSurface[] = ['M', 'D', 'B', 'L'];
  surfaces.push(tooth.type === 'incisor' || tooth.type === 'canine' ? 'I' : 'O');
  return surfaces;
};

export const dedupeSurfaces = (arr: readonly string[]): ToothSurface[] => {
  const present = new Set(arr.filter((s): s is ToothSurface => (TOOTH_SURFACES as readonly string[]).includes(s)));
  return TOOTH_SURFACES.filter((s) => present.has(s));
};

/**
 * Audit CLN-06: a stored tooth number written so that no notation is assumed - "FDI 36, Universal 19" (no slash: i18next HTML-escapes it in a message parameter) - for messages and previews that cannot know the
 * reader's chosen notation (the stored number mixes Universal 1-32 with FDI 51-85 for baby teeth).
 */
export const toothInBothNotations = (stored: number): string => {
  const tooth = TEETH.get(stored);
  return tooth ? `FDI ${tooth.fdi}, Universal ${tooth.universal_label}` : String(stored);
};
