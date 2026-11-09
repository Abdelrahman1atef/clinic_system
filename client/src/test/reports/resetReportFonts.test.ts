import { describe, expect, it } from 'vitest';
import { Font } from '@react-pdf/renderer';
import { FONT_FAMILY, registerReportFonts, resetReportFonts } from '../../reports/fonts';

/**
 * 062 FR-070: `resetReportFonts` reaches into react-pdf's own objects (`Font.fontFamilies[family].sources[i].data / .loadResultPromise`). Those are not public API, so a renamed
 * field after an upgrade would turn the reset into a silent no-op and the lost-letter bug would come back with no error. This test (in the normal suite, with the real library)
 * fails loudly instead.
 */
type Source = { data: unknown; loadResultPromise: unknown };
const sourcesOf = () => (Font as unknown as { fontFamilies: Record<string, { sources: Source[] }> }).fontFamilies?.[FONT_FAMILY]?.sources;

describe('resetReportFonts against the real react-pdf', () => {
  it('finds the registered Cairo sources with the fields the reset clears', () => {
    registerReportFonts();
    const sources = sourcesOf();
    expect(Array.isArray(sources), 'react-pdf no longer exposes Font.fontFamilies[family].sources: update resetReportFonts').toBe(true);
    expect(sources.length).toBe(4);
    for (const source of sources) {
      expect(Object.keys(source), 'react-pdf renamed the font source fields: update resetReportFonts').toEqual(expect.arrayContaining(['data', 'loadResultPromise']));
    }
  });

  it('clears what a loaded font keeps', () => {
    registerReportFonts();
    const sources = sourcesOf();
    for (const source of sources) {
      source.data = { parsed: true };
      source.loadResultPromise = Promise.resolve();
    }
    resetReportFonts();
    for (const source of sources) {
      expect(source.data).toBeNull();
      expect(source.loadResultPromise).toBeNull();
    }
  });
});
