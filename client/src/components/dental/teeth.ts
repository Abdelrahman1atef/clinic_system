/**
 * Spec §10 dental numbering: permanent teeth in Universal 1–32 (FDI 18…11, 21…28, 38…31, 41…48);
 * deciduous teeth stored as FDI 51–55, 61–65, 71–75, 81–85 (Universal labels A–T — see
 * docs/mvp-specification-v1.md §10 Dental-Specific Constants, v1.1). Mirrors server/src/shared/teeth.ts.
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
  /** 1 = central incisor … 8 = third molar (or 5 for a deciduous second molar) — picks the crown shape. */
  positionFromMidline: number;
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
    positionFromMidline: distance,
  };
};

export const PERMANENT_TEETH: readonly ToothInfo[] = Array.from({ length: 32 }, (_, i) => buildPermanentTooth(i + 1));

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
    positionFromMidline: position,
  };
};

export const DECIDUOUS_TEETH: readonly ToothInfo[] = DECIDUOUS_LABELS.map(([label, fdi], i) => buildDeciduousTooth(label, fdi, i + 1));

export const TEETH: ReadonlyMap<number, ToothInfo> = new Map(
  [...PERMANENT_TEETH, ...DECIDUOUS_TEETH].map((tooth) => [tooth.number, tooth]),
);

export const TOOTH_SURFACES = ['M', 'O', 'D', 'B', 'L', 'I'] as const;
export type ToothSurface = (typeof TOOTH_SURFACES)[number];

export const isValidToothNumber = (n: number): boolean => TEETH.has(n);

export const surfacesFor = (n: number): ToothSurface[] => {
  const tooth = TEETH.get(n);
  if (!tooth) return [];
  const surfaces: ToothSurface[] = ['M', 'D', 'B', 'L'];
  surfaces.push(tooth.type === 'incisor' || tooth.type === 'canine' ? 'I' : 'O');
  return surfaces;
};
