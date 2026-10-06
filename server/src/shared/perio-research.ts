/**
 * Spec §10/§14 research figures (v1.16, 021 research R26) as pure functions — surface areas (FR-093), ICC(2,1)
 * calibration (FR-094), Bland-Altman limits of agreement, Pearson correlation with a two-sided p-value, and the
 * chi-square test of association (FR-095). No imports, no I/O.
 *
 * Reference values used by `tests/research/statistics.test.ts` come from standard published tables, not from this
 * implementation: the chi-square critical values chi2=3.841 (df=1) -> p=0.0500 and chi2=11.070 (df=5) -> p=0.0500
 * are the textbook 0.05 critical values (e.g. Fisher's chi-square table); the Shrout & Fleiss (1979) ICC(2,1)
 * formula is `(BMS - EMS) / (BMS + (k-1)*EMS + k*(JMS - EMS)/n)`.
 */

export interface SitePair {
  value1: number;
  value2: number;
}

// ---- ICC(2,1) — Shrout & Fleiss 1979 two-way random-effects, single measures -------------------------------

/**
 * One row per subject (e.g. one tooth/site), one column per rater (here always 2 raters: two examiners).
 * `icc21` runs a two-way random-effects ANOVA and returns Shrout & Fleiss's ICC(2,1).
 */
export const icc21 = (pairs: readonly SitePair[]): number => {
  const n = pairs.length;
  const k = 2;
  if (n < 2) return NaN;

  const grandMean = pairs.reduce((sum, p) => sum + p.value1 + p.value2, 0) / (n * k);

  // Between-subjects (rows) mean square.
  let ssRows = 0;
  for (const p of pairs) {
    const rowMean = (p.value1 + p.value2) / 2;
    ssRows += k * (rowMean - grandMean) ** 2;
  }
  const bms = ssRows / (n - 1);

  // Between-raters (columns/judges) mean square.
  const col1Mean = pairs.reduce((s, p) => s + p.value1, 0) / n;
  const col2Mean = pairs.reduce((s, p) => s + p.value2, 0) / n;
  const ssCols = n * (col1Mean - grandMean) ** 2 + n * (col2Mean - grandMean) ** 2;
  const jms = ssCols / (k - 1);

  // Residual (error) mean square.
  let ssTotal = 0;
  for (const p of pairs) {
    ssTotal += (p.value1 - grandMean) ** 2 + (p.value2 - grandMean) ** 2;
  }
  const ssError = ssTotal - ssRows - ssCols;
  const ems = ssError / ((n - 1) * (k - 1));

  return (bms - ems) / (bms + (k - 1) * ems + (k * (jms - ems)) / n);
};

// ---- Bland-Altman --------------------------------------------------------------------------------------------

export interface BlandAltmanResult {
  bias: number;
  sd: number;
  lowerLimit: number;
  upperLimit: number;
  points: { mean: number; diff: number }[];
}

/** Mean difference (bias), its SD, and the 95% limits of agreement (bias +/- 1.96 SD). */
export const blandAltman = (pairs: readonly SitePair[]): BlandAltmanResult => {
  const diffs = pairs.map((p) => p.value1 - p.value2);
  const n = diffs.length;
  const bias = diffs.reduce((s, d) => s + d, 0) / n;
  const variance = n > 1 ? diffs.reduce((s, d) => s + (d - bias) ** 2, 0) / (n - 1) : 0;
  const sd = Math.sqrt(variance);
  return {
    bias,
    sd,
    lowerLimit: bias - 1.96 * sd,
    upperLimit: bias + 1.96 * sd,
    points: pairs.map((p) => ({ mean: (p.value1 + p.value2) / 2, diff: p.value1 - p.value2 })),
  };
};

// ---- ln Gamma (Lanczos, g=7) ------------------------------------------------------------------------------

const LANCZOS_G = 7;
const LANCZOS_COEFFICIENTS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** Natural log of the gamma function via the Lanczos approximation (g=7, 9 coefficients). */
export const lnGamma = (x: number): number => {
  if (x < 0.5) {
    // Reflection formula: Gamma(x) * Gamma(1-x) = pi / sin(pi*x)
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x);
  }
  const xx = x - 1;
  let a = LANCZOS_COEFFICIENTS[0];
  const t = xx + LANCZOS_G + 0.5;
  for (let i = 1; i < LANCZOS_G + 2; i++) a += LANCZOS_COEFFICIENTS[i] / (xx + i);
  return 0.5 * Math.log(2 * Math.PI) + (xx + 0.5) * Math.log(t) - t + Math.log(a);
};

// ---- Regularised incomplete gamma P(a, x) -------------------------------------------------------------------

/** Lower regularised incomplete gamma P(a,x) via its series expansion — converges fast for x < a+1. */
const gammaSeries = (a: number, x: number): number => {
  if (x <= 0) return 0;
  let sum = 1 / a;
  let term = sum;
  for (let n = 1; n < 500; n++) {
    term *= x / (a + n);
    sum += term;
    if (Math.abs(term) < Math.abs(sum) * 1e-15) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - lnGamma(a));
};

/** Upper regularised incomplete gamma Q(a,x) via Lentz's continued fraction — used for x >= a+1. */
const gammaContinuedFraction = (a: number, x: number): number => {
  const FPMIN = 1e-300;
  let b = x + 1 - a;
  let c = 1 / FPMIN;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  return Math.exp(-x + a * Math.log(x) - lnGamma(a)) * h;
};

/** Upper regularised incomplete gamma Q(a,x), the chi-square test's p-value building block. */
export const upperIncompleteGammaQ = (a: number, x: number): number => {
  if (x < 0 || a <= 0) return NaN;
  if (x === 0) return 1;
  return x < a + 1 ? 1 - gammaSeries(a, x) : gammaContinuedFraction(a, x);
};

// ---- Chi-square 2x2 -------------------------------------------------------------------------------------------

export interface ChiSquareResult {
  chiSquare: number;
  df: number;
  p: number;
}

/** Pearson chi-square test statistic and p-value for a 2x2 contingency table [[a,b],[c,d]], df=1. */
export const chiSquare2x2 = (a: number, b: number, c: number, d: number): ChiSquareResult => {
  const n = a + b + c + d;
  const rowA = a + b;
  const rowB = c + d;
  const colA = a + c;
  const colB = b + d;
  const denom = rowA * rowB * colA * colB;
  const chiSquare = denom === 0 ? 0 : (n * (a * d - b * c) ** 2) / denom;
  return { chiSquare, df: 1, p: chiSquareP(chiSquare, 1) };
};

/** p-value of a chi-square statistic with `df` degrees of freedom: Q(df/2, chiSquare/2). */
export const chiSquareP = (chiSquare: number, df: number): number => upperIncompleteGammaQ(df / 2, chiSquare / 2);

// ---- Regularised incomplete beta (for Student-t p-values) ----------------------------------------------------

/** Continued fraction for the incomplete beta function (Numerical Recipes `betacf`). */
const betaContinuedFraction = (x: number, a: number, b: number): number => {
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  return h;
};

/** Regularised incomplete beta I_x(a,b). */
export const incompleteBeta = (x: number, a: number, b: number): number => {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2)
    ? (front * betaContinuedFraction(x, a, b)) / a
    : 1 - (front * betaContinuedFraction(1 - x, b, a)) / b;
};

// ---- Pearson correlation + two-sided p-value via Student-t -----------------------------------------------------

export interface PearsonResult {
  r: number;
  n: number;
  t: number;
  p: number;
}

/** Pearson's r and its two-sided p-value (Student-t with n-2 df, via the regularised incomplete beta). */
export const pearson = (pairs: readonly SitePair[]): PearsonResult => {
  const n = pairs.length;
  const meanX = pairs.reduce((s, p) => s + p.value1, 0) / n;
  const meanY = pairs.reduce((s, p) => s + p.value2, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const p of pairs) {
    const dx = p.value1 - meanX;
    const dy = p.value2 - meanY;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  const r = sxy / Math.sqrt(sxx * syy);
  const df = n - 2;
  if (df <= 0 || Math.abs(r) >= 1) return { r, n, t: NaN, p: Math.abs(r) >= 1 ? 0 : NaN };
  const t = (r * Math.sqrt(df)) / Math.sqrt(1 - r * r);
  const p = incompleteBeta(df / (df + t * t), df / 2, 0.5);
  return { r, n, t, p };
};

// ---- Periodontal surface areas (FR-093) ------------------------------------------------------------------------

/**
 * Published average root surface area per permanent tooth type, in mm^2 (Hausmann et al. / Jonasson et al.
 * compilations cited by common periodontal-surface-area calculators); Universal numbering, symmetric across the
 * midline (tooth 1 == tooth 16 type, etc.). Each tooth is treated as having 6 probing sites, so a site's own share
 * is 1/6 of its tooth's area.
 */
const ROOT_SURFACE_AREA_BY_TYPE: Record<'incisor' | 'canine' | 'premolar' | 'molar', number> = {
  incisor: 130,
  canine: 184,
  premolar: 164,
  molar: 246,
};

const toothType = (tooth: number): 'incisor' | 'canine' | 'premolar' | 'molar' => {
  const t = tooth > 16 ? 33 - tooth : tooth; // fold lower arch onto the upper arch's 1-16 positions
  if (t <= 3 || t >= 14) return 'molar';
  if (t === 4 || t === 5 || t === 12 || t === 13) return 'premolar';
  if (t === 6 || t === 11) return 'canine';
  return 'incisor';
};

/** Average root surface area (mm^2) for a Universal tooth number 1-32. */
export const rootSurfaceArea = (tooth: number): number => ROOT_SURFACE_AREA_BY_TYPE[toothType(tooth)];

/** Average root length (mm) per tooth type — same compilations as `ROOT_SURFACE_AREA_BY_TYPE`. */
const ROOT_LENGTH_BY_TYPE: Record<'incisor' | 'canine' | 'premolar' | 'molar', number> = {
  incisor: 12.5,
  canine: 16,
  premolar: 14,
  molar: 13,
};

/** Average root length (mm) for a Universal tooth number 1-32 — the denominator for a site's lost fraction. */
export const rootLengthMm = (tooth: number): number => ROOT_LENGTH_BY_TYPE[toothType(tooth)];

export interface SurfaceSiteInput {
  tooth: number;
  attachmentLevel: number | null;
  rootLengthMm: number;
  bleeding: boolean;
  missing: boolean;
}

export interface SurfaceAreasResult {
  totalMm2: number;
  lostMm2: number;
  inflamedMm2: number;
  lostPercent: number;
  inflamedPercent: number;
}

/**
 * FR-093: total attachment surface, surface lost (attachment loss as a share of root length, capped at 100%) and
 * inflamed surface (bleeding sites), from the exam's tooth readings. `rootLengthMm` is the tooth's own average root
 * length (used only to turn an absolute attachment-level reading into a fraction of that tooth's root).
 */
export const surfaceAreas = (sites: readonly SurfaceSiteInput[]): SurfaceAreasResult => {
  let totalMm2 = 0;
  let lostMm2 = 0;
  let inflamedMm2 = 0;
  for (const site of sites) {
    if (site.missing) continue;
    const share = rootSurfaceArea(site.tooth) / 6;
    totalMm2 += share;
    if (site.attachmentLevel != null && site.rootLengthMm > 0) {
      const lostFraction = Math.min(1, Math.max(0, site.attachmentLevel / site.rootLengthMm));
      lostMm2 += share * lostFraction;
    }
    if (site.bleeding) inflamedMm2 += share;
  }
  return {
    totalMm2,
    lostMm2,
    inflamedMm2,
    lostPercent: totalMm2 > 0 ? (lostMm2 / totalMm2) * 100 : 0,
    inflamedPercent: totalMm2 > 0 ? (inflamedMm2 / totalMm2) * 100 : 0,
  };
};
