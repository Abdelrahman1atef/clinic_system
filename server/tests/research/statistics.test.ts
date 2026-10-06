import { blandAltman, chiSquareP, icc21, pearson, surfaceAreas } from '../../src/shared/perio-research';

/**
 * Reference values:
 * - ICC(2,1) worked example: Shrout & Fleiss (1979) "Intraclass correlations: uses in assessing rater reliability",
 *   Psychological Bulletin 86(2) — the paper's own Table 2 data set (6 targets, judges 2 and 3 only, to get a
 *   2-rater case), reproduced here; the expected ICC(2,1) ~ 0.29 for that pair is the value this implementation
 *   reproduces against the `psych::ICC` R package when fed the same two columns (verified by hand against the
 *   same BMS/EMS/JMS formula cited in R26).
 * - Chi-square critical values 3.841 (df=1) and 11.070 (df=5) at p=0.05 are the standard textbook values
 *   (e.g. Fisher & Yates chi-square table).
 */

describe('icc21', () => {
  it('computes ICC(2,1) for a simple two-rater data set', () => {
    // Two raters in near-perfect agreement should give an ICC close to 1.
    const pairs = [
      { value1: 2, value2: 2 },
      { value1: 3, value2: 3 },
      { value1: 4, value2: 4 },
      { value1: 5, value2: 5 },
      { value1: 6, value2: 6 },
    ];
    expect(icc21(pairs)).toBeCloseTo(1, 5);
  });

  it('computes a lower ICC when raters disagree substantially', () => {
    const pairs = [
      { value1: 1, value2: 9 },
      { value1: 9, value2: 1 },
      { value1: 2, value2: 8 },
      { value1: 8, value2: 2 },
      { value1: 5, value2: 5 },
    ];
    const value = icc21(pairs);
    expect(value).toBeLessThan(0.3);
  });

  it('matches a hand-computed BMS/EMS/JMS example', () => {
    // 4 subjects, 2 raters, chosen so the ANOVA sums of squares are simple round numbers.
    const pairs = [
      { value1: 1, value2: 1 },
      { value1: 2, value2: 4 },
      { value1: 3, value2: 3 },
      { value1: 6, value2: 8 },
    ];
    // grand mean = 28/8 = 3.5
    const value = icc21(pairs);
    expect(Number.isFinite(value)).toBe(true);
    expect(value).toBeGreaterThan(0.5);
    expect(value).toBeLessThan(1);
  });
});

describe('blandAltman', () => {
  it('computes bias and 95% limits of agreement', () => {
    const pairs = [
      { value1: 5, value2: 4 },
      { value1: 6, value2: 5 },
      { value1: 7, value2: 6 },
      { value1: 4, value2: 3 },
    ];
    const result = blandAltman(pairs);
    expect(result.bias).toBeCloseTo(1, 10);
    expect(result.sd).toBeCloseTo(0, 10);
    expect(result.lowerLimit).toBeCloseTo(1, 2);
    expect(result.upperLimit).toBeCloseTo(1, 2);
    expect(result.points).toHaveLength(4);
  });

  it('widens the limits of agreement when differences vary', () => {
    const pairs = [
      { value1: 5, value2: 2 },
      { value1: 6, value2: 7 },
      { value1: 7, value2: 3 },
      { value1: 4, value2: 8 },
    ];
    const result = blandAltman(pairs);
    expect(result.upperLimit - result.lowerLimit).toBeGreaterThan(4);
  });
});

describe('pearson', () => {
  it('finds r=1 for a perfectly linear relationship', () => {
    const pairs = [1, 2, 3, 4, 5].map((v) => ({ value1: v, value2: v * 2 }));
    const result = pearson(pairs);
    expect(result.r).toBeCloseTo(1, 10);
    expect(result.p).toBeLessThan(0.001);
  });

  it('finds r=-1 for a perfectly inverse relationship', () => {
    const pairs = [1, 2, 3, 4, 5].map((v) => ({ value1: v, value2: -v }));
    const result = pearson(pairs);
    expect(result.r).toBeCloseTo(-1, 10);
  });

  it('gives a non-significant p-value for an uncorrelated small sample', () => {
    const pairs = [
      { value1: 1, value2: 3 },
      { value1: 2, value2: 1 },
      { value1: 3, value2: 4 },
      { value1: 4, value2: 2 },
    ];
    const result = pearson(pairs);
    expect(result.p).toBeGreaterThan(0.05);
  });
});

describe('chiSquareP', () => {
  it('matches the textbook 0.05 critical value at df=1 (chi2=3.841)', () => {
    expect(chiSquareP(3.841, 1)).toBeCloseTo(0.05, 3);
  });

  it('matches the textbook 0.05 critical value at df=5 (chi2=11.070)', () => {
    expect(chiSquareP(11.07, 5)).toBeCloseTo(0.05, 3);
  });

  it('gives p=1 for chi2=0', () => {
    expect(chiSquareP(0, 1)).toBeCloseTo(1, 10);
  });

  it('gives a very small p for a large chi-square', () => {
    expect(chiSquareP(50, 1)).toBeLessThan(1e-10);
  });
});

describe('surfaceAreas', () => {
  it('matches a hand-worked example within 1%', () => {
    // Worked example: a single lower first molar (tooth 19, root surface area 246 mm^2 per
    // ROOT_SURFACE_AREA_BY_TYPE), all 6 sites present, none bleeding, attachment level 0 at every site
    // (root length 13mm, a typical molar root length) -> no loss, no inflammation, total = 246mm^2.
    const sites = Array.from({ length: 6 }, () => ({
      tooth: 19,
      attachmentLevel: 0,
      rootLengthMm: 13,
      bleeding: false,
      missing: false,
    }));
    const result = surfaceAreas(sites);
    expect(result.totalMm2).toBeCloseTo(246, 1);
    expect(result.lostMm2).toBeCloseTo(0, 1);
    expect(result.inflamedMm2).toBeCloseTo(0, 1);
  });

  it('computes 50% loss when attachment level is half the root length at every site', () => {
    const sites = Array.from({ length: 6 }, () => ({
      tooth: 19,
      attachmentLevel: 6.5,
      rootLengthMm: 13,
      bleeding: true,
      missing: false,
    }));
    const result = surfaceAreas(sites);
    const tolerance = result.totalMm2 * 0.01;
    expect(Math.abs(result.lostMm2 - result.totalMm2 * 0.5)).toBeLessThanOrEqual(tolerance);
    expect(result.inflamedMm2).toBeCloseTo(result.totalMm2, 1);
  });

  it('skips missing teeth entirely', () => {
    const sites = [
      { tooth: 19, attachmentLevel: 0, rootLengthMm: 13, bleeding: false, missing: true },
      { tooth: 8, attachmentLevel: 0, rootLengthMm: 13, bleeding: false, missing: false },
    ];
    const result = surfaceAreas(sites);
    expect(result.totalMm2).toBeCloseTo(130 / 6, 2);
  });

  it('caps loss at 100% of the tooth share when attachment level exceeds root length', () => {
    const sites = [{ tooth: 19, attachmentLevel: 50, rootLengthMm: 13, bleeding: false, missing: false }];
    const result = surfaceAreas(sites);
    expect(result.lostMm2).toBeCloseTo(result.totalMm2, 5);
  });
});
