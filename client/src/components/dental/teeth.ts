/**
 * Spec §10 dental numbering: permanent teeth in Universal 1–32 (FDI 18…11, 21…28, 38…31, 41…48);
 * deciduous teeth stored as FDI 51–55, 61–65, 71–75, 81–85 (Universal labels A–T — see
 * docs/mvp-specification-v1.md §10 Dental-Specific Constants, v1.1). Mirrors server/src/shared/teeth.ts.
 */

import type { Tooth, ToothConditionType } from '../../api/dental';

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

const SITE_BY_FDI: ReadonlyMap<number, ToothInfo> = new Map([...TEETH.values()].map((tooth) => [tooth.fdi, tooth]));

/**
 * 021 mirror of server shared/teeth.ts (MVP v1.16 §7 rule 10, §21 hub edge case 4): the other tooth of a site — a
 * primary tooth's permanent successor (55 → 4) or a permanent tooth's predecessor (4 → 55); null for a permanent molar
 * or a number that is not a tooth. The tooth history shows both teeth of a site, each entry labelled.
 */
export const siteCounterpart = (n: number): number | null => {
  const tooth = TEETH.get(n);
  if (!tooth) return null;
  const quadrant = Math.floor(tooth.fdi / 10);
  const position = tooth.fdi % 10;
  if (position > 5) return null;
  const fdi = (tooth.dentition === 'deciduous' ? quadrant - 4 : quadrant + 4) * 10 + position;
  return SITE_BY_FDI.get(fdi)?.number ?? null;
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

/** Unicode LEFT-TO-RIGHT ISOLATE and POP DIRECTIONAL ISOLATE. */
const LRI = String.fromCharCode(0x2066);
const PDI = String.fromCharCode(0x2069);

/** A stored tooth number in the given notation, for running text: Palmer brackets are isolated left-to-right so they
 * keep their shape inside Arabic (research R19). A number that is not a tooth is shown as it is. */
export const toothLabelOf = (n: number, mode: LabelMode): string => {
  const tooth = TEETH.get(n);
  if (!tooth) return String(n);
  return mode === 'palmer' ? `${LRI}${toothLabel(tooth, mode)}${PDI}` : toothLabel(tooth, mode);
};

/** A stored tooth and its surfaces for running text — "37 (M, O)" in FDI. Audit 2026-10-25 CLN-02: screens printed the
 * stored Universal number ("#18") beside labels in the reader's notation — a wrong-tooth risk. */
export const toothWithSurfacesOf = (n: number, surfaces: readonly string[], mode: LabelMode): string =>
  `${toothLabelOf(n, mode)}${surfaces.length > 0 ? ` (${surfaces.join(', ')})` : ''}`;

/** The notation a printed report uses: the reader's, except Palmer, whose quadrant brackets the report font (Cairo) has
 * no glyphs for — it prints in FDI, and the report names the notation it used (audit 2026-10-25 CLN-02, CLN-06). */
export const printLabelMode = (mode: LabelMode): Exclude<LabelMode, 'palmer'> => (mode === 'palmer' ? 'fdi' : mode);

// ---- typed input in the chart's notation (013 B010-1, research R8) --------------------------------

const BY_FDI: ReadonlyMap<number, ToothInfo> = new Map([...TEETH.values()].map((t) => [t.fdi, t]));
const BY_UNIVERSAL_LETTER: ReadonlyMap<string, number> = new Map(DECIDUOUS_LABELS);
const PALMER_QUADRANTS: Record<string, number> = { UR: 1, UL: 2, LL: 3, LR: 4 };

/** Arabic-Indic (U+0660…) and extended (U+06F0…) digits → ASCII; case, spaces, `-`, `.`, `#` dropped. */
const normaliseToothInput = (raw: string): string =>
  raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .toUpperCase()
    .replace(/[\s.#-]/g, '');

/** Palmer quadrant (1 UR … 4 LR) + position (1–8, or A–E for a deciduous tooth) → the stored number. */
const fromPalmer = (quadrant: number, position: string): number | null => {
  const fdi = /\d/.test(position) ? quadrant * 10 + Number(position) : (quadrant + 4) * 10 + DECIDUOUS_POSITIONS.indexOf(position) + 1;
  return BY_FDI.get(fdi)?.number ?? null;
};

/**
 * Reads a typed tooth in the given notation and returns its stored §10 number (Universal 1–32 for permanent
 * teeth, FDI 51–85 for deciduous ones), or null when it is not a tooth in that notation.
 * - Universal: `1`–`32`, `A`–`T`.
 * - FDI: `11`–`48`, `51`–`85`.
 * - Palmer: `UR6`, `UL D` (quadrant + 1–8 or A–E) or the chart's own bracket forms `6┘ └6 ┌6 6┐`.
 */
export const parseToothLabel = (raw: string, mode: LabelMode): number | null => {
  const input = normaliseToothInput(raw);
  if (!input) return null;
  if (mode === 'universal') {
    if (/^\d{1,2}$/.test(input)) {
      const n = Number(input);
      return n >= 1 && n <= 32 ? n : null;
    }
    return BY_UNIVERSAL_LETTER.get(input) ?? null;
  }
  if (mode === 'fdi') return /^\d{2}$/.test(input) ? BY_FDI.get(Number(input))?.number ?? null : null;
  const prefixed = /^(UR|UL|LL|LR)([1-8A-E])$/.exec(input);
  if (prefixed) return fromPalmer(PALMER_QUADRANTS[prefixed[1]], prefixed[2]);
  const bracket =
    /^([1-8A-E])┘$/.exec(input) ? [1, input[0]] :
    /^└([1-8A-E])$/.exec(input) ? [2, input[1]] :
    /^┌([1-8A-E])$/.exec(input) ? [3, input[1]] :
    /^([1-8A-E])┐$/.exec(input) ? [4, input[0]] : null;
  return bracket ? fromPalmer(bracket[0] as number, bracket[1] as string) : null;
};

/**
 * Owner 2026-10-23: several teeth typed in one field ("14, 15, 16" or "3 4 5"), in the chart's notation. Commas
 * (also `،` and `;`) always separate; spaces separate only when every part is a tooth on its own, so a Palmer
 * "UL D" stays one tooth. Each tooth once, in the order typed; `invalid` when any part is not a tooth.
 */
export const parseToothList = (raw: string, mode: LabelMode): { teeth: number[]; invalid: boolean } => {
  const teeth: number[] = [];
  let invalid = false;
  for (const piece of raw.split(/[,،;]+/)) {
    if (piece.trim() === '') continue;
    const words = piece.trim().split(/\s+/).map((word) => parseToothLabel(word, mode));
    const found = words.length > 1 && words.every((n) => n != null) ? (words as number[]) : [parseToothLabel(piece, mode)];
    for (const n of found) {
      if (n == null) invalid = true;
      else if (!teeth.includes(n)) teeth.push(n);
    }
  }
  return { teeth, invalid };
};

/**
 * Surfaces chosen once for several teeth, as they apply to tooth `n`: the biting surface is occlusal on a back
 * tooth and incisal on a front one; anything the tooth does not have is left out (the API refuses it).
 */
export const surfacesOnTooth = (n: number, chosen: readonly string[]): string[] => {
  const allowed: readonly string[] = surfacesFor(n);
  const biting = allowed.includes('O') ? 'O' : 'I';
  return [...new Set(chosen.map((s) => (s === 'O' || s === 'I' ? biting : s)))].filter((s) => allowed.includes(s));
};

export type ToothQuadrant = 'ur' | 'ul' | 'll' | 'lr';
const PERMANENT_KINDS = ['central_incisor', 'lateral_incisor', 'canine', 'first_premolar', 'second_premolar', 'first_molar', 'second_molar', 'third_molar'] as const;
const PRIMARY_KINDS = ['central_incisor', 'lateral_incisor', 'canine', 'first_molar', 'second_molar'] as const;

/** Anatomical name parts of a stored tooth ("upper left" + "first premolar"), for i18n. */
export const toothNameParts = (n: number): { quadrant: ToothQuadrant; kind: string; primary: boolean } | null => {
  const tooth = TEETH.get(n);
  if (!tooth) return null;
  const q = Math.floor(tooth.fdi / 10);
  const quadrant = (['ur', 'ul', 'll', 'lr'] as const)[(q > 4 ? q - 4 : q) - 1];
  const position = tooth.fdi % 10;
  const primary = tooth.dentition === 'deciduous';
  return { quadrant, kind: (primary ? PRIMARY_KINDS : PERMANENT_KINDS)[position - 1], primary };
};

/** Spec §10 rule 2 mirror (server dental.service `defaultChartType`): adult at 12+ or with no date of birth.
 * Compares YYYY-MM-DD parts so no time zone can shift the birthday. */
export const ADULT_AGE_THRESHOLD = 12;
export const defaultChartType = (dateOfBirth: string | null | undefined, today: string): 'adult' | 'child' => {
  if (!dateOfBirth) return 'adult';
  const [by, bm, bd] = dateOfBirth.slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age >= ADULT_AGE_THRESHOLD ? 'adult' : 'child';
};

/** Condition types in clinical grouping — hard tissue, failed restorations (021 US6, FR-041), pulp and periapex, then
 * support (research R23) with the peri-implant types (021 US7 — the condition form offers them on implants only). */
export const CONDITION_TYPE_ORDER: readonly ToothConditionType[] = [
  'caries', 'root_caries', 'fracture', 'attrition', 'abrasion', 'abfraction', 'erosion', 'discoloration', 'calculus',
  'filling_defect', 'crown_margin_leakage', 'open_contact',
  'pulpitis', 'pulp_necrosis', 'periapical_lesion', 'abscess', 'periodontitis', 'peri_implant_mucositis', 'peri_implantitis', 'resorption', 'retained_root', 'other',
];

// ---- 016: chart layout helpers that carry no artwork (shared by the Advanced chart and the picker) -----

/** The chart's 16 columns from the patient's right (0) to left (15): FDI position 8 … 1 | 1 … 8. Deciduous teeth
 * sit under their permanent successors (55 → column 3, 51 → 7, 61 → 8, 65 → 12). */
export const columnOf = (fdi: number): number => {
  const quadrant = Math.floor(fdi / 10);
  const position = fdi % 10;
  return quadrant === 1 || quadrant === 4 || quadrant === 5 || quadrant === 8 ? 8 - position : 7 + position;
};

export type ChartBand = 'upper-permanent' | 'upper-deciduous' | 'lower-deciduous' | 'lower-permanent';
export const CHART_BANDS: readonly ChartBand[] = ['upper-permanent', 'upper-deciduous', 'lower-deciduous', 'lower-permanent'];

export const bandOf = (tooth: { fdi: number; dentition: Dentition | null }): ChartBand => {
  const quadrant = Math.floor(tooth.fdi / 10);
  const upper = quadrant === 1 || quadrant === 2 || quadrant === 5 || quadrant === 6;
  const dentition = tooth.dentition ?? (quadrant > 4 ? 'deciduous' : 'permanent');
  return `${upper ? 'upper' : 'lower'}-${dentition}` as ChartBand;
};

/** Reading order — the Advanced chart's tab order and the picker's Shift ranges: band by band from top to bottom,
 * then by column from left to right. */
export const readingOrderOf = <T extends { fdi: number; dentition: Dentition | null }>(teeth: readonly T[]): T[] =>
  [...teeth].sort((a, b) => CHART_BANDS.indexOf(bandOf(a)) - CHART_BANDS.indexOf(bandOf(b)) || columnOf(a.fdi) - columnOf(b.fdi));

/**
 * 021 US8 (FR-049): the stored number one step from `from` in reading order among `numbers` (the teeth a chart draws) —
 * `1` the next, `-1` the previous, or the first / last. Null past either end, or when `from` is not among them.
 */
export const stepInReadingOrder = (numbers: readonly number[], from: number, step: 1 | -1 | 'first' | 'last'): number | null => {
  const ordered = readingOrderOf(numbers.flatMap((n) => (TEETH.has(n) ? [TEETH.get(n)!] : []))).map((tooth) => tooth.number);
  if (ordered.length === 0) return null;
  if (step === 'first') return ordered[0];
  if (step === 'last') return ordered[ordered.length - 1];
  const at = ordered.indexOf(from);
  if (at < 0) return null;
  return ordered[at + step] ?? null;
};

/** 016 R12: present, condition-free teeth of a dentition for a chart that has not been read (never sent to the API). */
export const blankTeeth = (dentition: 'permanent' | 'deciduous' | 'mixed'): Tooth[] =>
  [...(dentition === 'deciduous' ? [] : PERMANENT_TEETH), ...(dentition === 'permanent' ? [] : DECIDUOUS_TEETH)].map((info) => ({
    id: `blank-${info.number}`,
    dental_chart_id: '',
    tooth_number: info.number,
    status: 'present',
    notes: null,
    dentition: info.dentition,
    type: info.type,
    universal_label: info.universal_label,
    fdi: info.fdi,
    valid_surfaces: surfacesFor(info.number),
    conditions: [],
    procedures: [],
    procedure_count: 0,
  }));

export const isUnrecordedTooth = (tooth: Tooth): boolean => 'unrecorded' in tooth && tooth.unrecorded === true;

export function visitChartTeeth(teeth: Tooth[]): Tooth[] {
  const recorded = new Set(teeth.map((tooth) => tooth.tooth_number));
  const unrecorded = blankTeeth('mixed')
    .filter((tooth) => !recorded.has(tooth.tooth_number))
    .map((tooth) => ({ ...tooth, unrecorded: true }));
  return [...teeth, ...unrecorded];
}
