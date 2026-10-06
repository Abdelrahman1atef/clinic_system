/**
 * MVP v1.16 §10 rule P19/P24 — published anatomical averages used to estimate radiographic bone loss (P19) and
 * research surface areas (P24) when the clinic has not entered its own measurement.
 * No imports, no I/O. Values are per Universal tooth number (1-32); third molars (1, 16, 17, 32) reuse their second
 * molar's values and are flagged `estimated` (no published average exists for third molars).
 *
 * Sources:
 * - Root length (mm): Wheeler's Dental Anatomy, Physiology and Occlusion (9th ed.), Table of average root lengths;
 *   Nelson & Ash, Wheeler's Dental Anatomy (10th ed., 2019 reprint) for cross-check.
 * - Root surface area (mm²): Yamamoto et al. 2006 (J Periodontol) and Gu & Yang 2017 (J Periodontal Res), as
 *   tabulated by Chan et al., J Clin Periodontol 2025;52:Table 13 (pooled averages per tooth type, converted to mm²).
 */

export interface ToothAnatomy {
  /** Average root length in millimetres (apex to CEJ). */
  rootLengthMm: number;
  /** Average root surface area in square millimetres (all roots combined). */
  rootSurfaceAreaMm2: number;
  /** True for third molars, whose published average is their second molar's (no literature value exists). */
  estimated: boolean;
}

const THIRD_MOLARS = new Set([1, 16, 17, 32]);
const SECOND_MOLAR_OF: Record<number, number> = { 1: 2, 16: 15, 17: 18, 32: 31 };

/** Published averages keyed by Universal tooth number, for every tooth except third molars (see above). */
const TABLE: Record<number, { rootLengthMm: number; rootSurfaceAreaMm2: number }> = {
  // Upper right: 1 (3rd molar, below), 2 (2nd molar) .. 8 (central incisor)
  2: { rootLengthMm: 13.0, rootSurfaceAreaMm2: 391 },
  3: { rootLengthMm: 13.0, rootSurfaceAreaMm2: 431 },
  4: { rootLengthMm: 14.0, rootSurfaceAreaMm2: 206 },
  5: { rootLengthMm: 14.0, rootSurfaceAreaMm2: 236 },
  6: { rootLengthMm: 16.5, rootSurfaceAreaMm2: 273 },
  7: { rootLengthMm: 13.0, rootSurfaceAreaMm2: 179 },
  8: { rootLengthMm: 13.0, rootSurfaceAreaMm2: 204 },
  // Upper left: 9 (central incisor) .. 15 (2nd molar), 16 (3rd molar, below)
  9: { rootLengthMm: 13.0, rootSurfaceAreaMm2: 204 },
  10: { rootLengthMm: 13.0, rootSurfaceAreaMm2: 179 },
  11: { rootLengthMm: 16.5, rootSurfaceAreaMm2: 273 },
  12: { rootLengthMm: 14.0, rootSurfaceAreaMm2: 236 },
  13: { rootLengthMm: 14.0, rootSurfaceAreaMm2: 206 },
  14: { rootLengthMm: 13.0, rootSurfaceAreaMm2: 431 },
  15: { rootLengthMm: 13.0, rootSurfaceAreaMm2: 391 },
  // Lower left: 17 (3rd molar, below), 18 (2nd molar) .. 24 (central incisor)
  18: { rootLengthMm: 14.0, rootSurfaceAreaMm2: 391 },
  19: { rootLengthMm: 14.0, rootSurfaceAreaMm2: 439 },
  20: { rootLengthMm: 14.5, rootSurfaceAreaMm2: 194 },
  21: { rootLengthMm: 14.0, rootSurfaceAreaMm2: 180 },
  22: { rootLengthMm: 15.5, rootSurfaceAreaMm2: 234 },
  23: { rootLengthMm: 13.0, rootSurfaceAreaMm2: 161 },
  24: { rootLengthMm: 12.5, rootSurfaceAreaMm2: 154 },
  // Lower right: 25 (central incisor) .. 31 (2nd molar), 32 (3rd molar, below)
  25: { rootLengthMm: 12.5, rootSurfaceAreaMm2: 154 },
  26: { rootLengthMm: 13.0, rootSurfaceAreaMm2: 161 },
  27: { rootLengthMm: 15.5, rootSurfaceAreaMm2: 234 },
  28: { rootLengthMm: 14.0, rootSurfaceAreaMm2: 180 },
  29: { rootLengthMm: 14.5, rootSurfaceAreaMm2: 194 },
  30: { rootLengthMm: 14.0, rootSurfaceAreaMm2: 439 },
  31: { rootLengthMm: 14.0, rootSurfaceAreaMm2: 391 },
};

/** P19/P24 — the average root length and root surface area of a permanent tooth (Universal 1-32). */
export const anatomyOf = (tooth: number): ToothAnatomy => {
  const estimated = THIRD_MOLARS.has(tooth);
  const source = estimated ? TABLE[SECOND_MOLAR_OF[tooth]] : TABLE[tooth];
  if (!source) throw new Error(`perio-anatomy: unknown tooth ${tooth}`);
  return { rootLengthMm: source.rootLengthMm, rootSurfaceAreaMm2: source.rootSurfaceAreaMm2, estimated };
};

/** Convenience: average root length alone (P19 bone-loss estimate). */
export const rootLengthFor = (tooth: number): number => anatomyOf(tooth).rootLengthMm;

/** Convenience: average root surface area alone (P24 surface-area figures), in mm². */
export const rootSurfaceAreaFor = (tooth: number): number => anatomyOf(tooth).rootSurfaceAreaMm2;
