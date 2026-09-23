/**
 * Spec §10 dental numbering: permanent teeth in Universal 1–32 (FDI 18…11, 21…28, 38…31, 41…48);
 * deciduous teeth stored as FDI 51–55, 61–65, 71–75, 81–85 (Universal labels A–T — see
 * docs/mvp-specification-v1.md §10 Dental-Specific Constants, v1.1). Mirrors server/src/shared/teeth.ts.
 */

import type { ToothConditionType } from '../../api/dental';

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

export const surfacesFor = (n: number): ToothSurface[] => {
  const tooth = TEETH.get(n);
  if (!tooth) return [];
  const surfaces: ToothSurface[] = ['M', 'D', 'B', 'L'];
  surfaces.push(tooth.type === 'incisor' || tooth.type === 'canine' ? 'I' : 'O');
  return surfaces;
};

/** How the odontogram labels teeth (FR-021, FR-026). Display only — stored numbers never change. */
export type LabelMode = 'universal' | 'fdi' | 'palmer';
export const LABEL_MODES: readonly LabelMode[] = ['universal', 'fdi', 'palmer'];

const DECIDUOUS_POSITIONS = 'ABCDE';

/** Palmer (Zsigmondy) notation from the FDI code: position 1–8 (deciduous A–E) with the quadrant
 * bracket — upper right `6┘`, upper left `└6`, lower left `┌6`, lower right `6┐` (research R19). */
const palmerLabel = (fdi: number): string => {
  const q = Math.floor(fdi / 10);
  const p = fdi % 10;
  const position = q > 4 ? DECIDUOUS_POSITIONS[p - 1] : String(p);
  switch (q > 4 ? q - 4 : q) {
    case 1: return `${position}┘`;
    case 2: return `└${position}`;
    case 3: return `┌${position}`;
    default: return `${position}┐`;
  }
};

export const toothLabel = (tooth: { universal_label: string; fdi: number }, mode: LabelMode): string =>
  mode === 'fdi' ? String(tooth.fdi) : mode === 'palmer' ? palmerLabel(tooth.fdi) : tooth.universal_label;

/** Condition types in clinical grouping — hard tissue, pulp and periapex, then support (research R23). */
export const CONDITION_TYPE_ORDER: readonly ToothConditionType[] = [
  'caries', 'root_caries', 'fracture', 'attrition', 'abrasion', 'abfraction', 'erosion', 'discoloration', 'calculus',
  'pulpitis', 'pulp_necrosis', 'periapical_lesion', 'abscess', 'periodontitis', 'resorption', 'retained_root', 'other',
];
