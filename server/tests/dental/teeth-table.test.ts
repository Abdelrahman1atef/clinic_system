import {
  PERMANENT_TEETH, DECIDUOUS_TEETH, TEETH, isValidToothNumber, surfacesFor, dedupeSurfaces, siteCounterpart, toothSiteNumbers,
} from '../../src/shared/teeth';
import { defaultChartType } from '../../src/modules/dental/dental.service';

describe('shared/teeth', () => {
  it('has exactly 52 valid tooth numbers (32 permanent + 20 deciduous)', () => {
    expect(PERMANENT_TEETH).toHaveLength(32);
    expect(DECIDUOUS_TEETH).toHaveLength(20);
    expect(TEETH.size).toBe(52);
  });

  it('rejects numbers just outside the valid quadrants', () => {
    for (const n of [56, 60, 66, 70, 76, 80, 86, 0, 33]) {
      expect(isValidToothNumber(n)).toBe(false);
    }
  });

  it('accepts every permanent and deciduous number', () => {
    for (const t of [...PERMANENT_TEETH, ...DECIDUOUS_TEETH]) {
      expect(isValidToothNumber(t.number)).toBe(true);
    }
  });

  it('maps Universal ↔ FDI for the permanent boundary teeth', () => {
    const cases: [number, string, number][] = [
      [1, '1', 18], [8, '8', 11], [9, '9', 21], [16, '16', 28],
      [17, '17', 38], [24, '24', 31], [25, '25', 41], [32, '32', 48],
    ];
    for (const [n, label, fdi] of cases) {
      const info = TEETH.get(n);
      expect(info?.universal_label).toBe(label);
      expect(info?.fdi).toBe(fdi);
    }
  });

  it('maps Universal letters ↔ FDI for the deciduous teeth', () => {
    const cases: [number, string][] = [[55, 'A'], [51, 'E'], [61, 'F'], [65, 'J'], [75, 'K'], [71, 'O'], [81, 'P'], [85, 'T']];
    for (const [n, label] of cases) {
      expect(TEETH.get(n)?.universal_label).toBe(label);
      expect(TEETH.get(n)?.fdi).toBe(n);
    }
  });

  it('gives I only to incisors/canines and O only to premolars/molars', () => {
    expect(surfacesFor(8)).toEqual(expect.arrayContaining(['I'])); // central incisor
    expect(surfacesFor(8)).not.toEqual(expect.arrayContaining(['O']));
    expect(surfacesFor(6)).toEqual(expect.arrayContaining(['I'])); // canine
    expect(surfacesFor(3)).toEqual(expect.arrayContaining(['O'])); // first molar
    expect(surfacesFor(3)).not.toEqual(expect.arrayContaining(['I']));
    expect(surfacesFor(5)).toEqual(expect.arrayContaining(['O'])); // premolar
  });

  it('dedupes surfaces and returns them in canonical order', () => {
    expect(dedupeSurfaces(['M', 'M', 'O'])).toEqual(['M', 'O']);
    expect(dedupeSurfaces(['I', 'B'])).toEqual(['B', 'I']);
  });

  it('pairs each primary tooth with its permanent successor at the same site (021 tooth history, §21 hub case 4)', () => {
    const pairs: [number, number][] = [[55, 4], [54, 5], [53, 6], [52, 7], [51, 8], [61, 9], [65, 13], [75, 20], [71, 24], [81, 25], [85, 29]];
    for (const [primary, permanent] of pairs) {
      expect(siteCounterpart(primary)).toBe(permanent);
      expect(siteCounterpart(permanent)).toBe(primary);
      expect(toothSiteNumbers(primary)).toEqual([primary, permanent]);
      expect(toothSiteNumbers(permanent)).toEqual([permanent, primary]);
    }
    // Permanent molars have no predecessor; a number that is not a tooth has no site.
    for (const molar of [1, 2, 3, 14, 15, 16, 17, 18, 19, 30, 31, 32]) {
      expect(siteCounterpart(molar)).toBeNull();
      expect(toothSiteNumbers(molar)).toEqual([molar]);
    }
    expect(siteCounterpart(56)).toBeNull();
    expect(toothSiteNumbers(56)).toEqual([]);
  });

  it('defaultChartType: adult at exactly 12 years, child just under, adult with no DOB', () => {
    const today = new Date('2026-06-15T00:00:00Z');
    expect(defaultChartType(new Date('2014-06-15T00:00:00Z'), today)).toBe('adult'); // exactly 12
    expect(defaultChartType(new Date('2014-06-16T00:00:00Z'), today)).toBe('child'); // one day short of 12
    expect(defaultChartType(null, today)).toBe('adult');
  });
});
