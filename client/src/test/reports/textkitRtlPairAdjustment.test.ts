// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { createElement as h } from 'react';
import { Document, Page, Text, Font, pdf } from '@react-pdf/renderer';
import { beforeAll, describe, expect, it } from 'vitest';
import { FONT_FAMILY, registerReportFonts } from '../../reports/fonts';

/**
 * 459 — the Arabic invoice printed الصفي for الصافي: the alef was drawn under the ف.
 *
 * Cause: @react-pdf/textkit lays a run out with `font.layout(..., 'ltr')` to stop fontkit reversing
 * the string, and that also makes a GPOS pair adjustment's advance land on the next glyph in the
 * array. In an RTL run the array is visual order, so that neighbour is the logical predecessor:
 * Cairo's -199 on the ف/ي pair was spent between ف and the alef before it, and the alef had no room
 * to draw.
 *
 * The fix is carried as a patch to @react-pdf/textkit (patches/@react-pdf+textkit+7.0.1.patch,
 * applied by the root postinstall). Reported upstream as
 * https://github.com/diegomura/react-pdf/issues/3705 — if that is fixed in a release, drop the
 * patch and delete these tests with it. These two tests exist so that the patch cannot disappear
 * quietly: one fails if the package no longer carries it, the other fails if the rendering goes back
 * to the broken shape. Each says which of the two happened.
 */

const patchMarker = '459: forcing LTR above means';

/** Every TJ array in the document, as the sequence of glyph codes and numbers it draws. */
const drawnRuns = (buffer: Buffer): { text: string; glyphs: number; numbers: number[] }[] => {
  const raw = buffer.toString('latin1');
  const runs: { text: string; glyphs: number; numbers: number[] }[] = [];
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) {
    let text: string;
    try {
      text = inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1');
    } catch {
      continue;
    }
    if (!text.includes('TJ')) continue;
    for (const array of text.matchAll(/\[([^\]]*)\]\s*TJ/g)) {
      const tokens = array[1];
      const glyphs = (tokens.match(/<[0-9A-Fa-f]+>/g) ?? []).length;
      const numbers = (tokens.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
      runs.push({ text: tokens.trim(), glyphs, numbers });
    }
  }
  return runs;
};

describe('the RTL pair adjustment is spent on the right neighbour', () => {
  beforeAll(async () => {
    registerReportFonts();
    const { sources } = Font.getRegisteredFonts()[FONT_FAMILY];
    await Promise.all(sources.map(async (source) => {
      const file = await readFile(resolve('public', source.src.slice(1)));
      source.src = `data:font/ttf;base64,${file.toString('base64')}`;
    }));
  });

  it('the textkit patch is applied', async () => {
    const textkit = await readFile(resolve(process.cwd(), '..', 'node_modules', '@react-pdf', 'textkit', 'lib', 'textkit.js'), 'utf8');
    expect(
      textkit.includes(patchMarker),
      'The @react-pdf/textkit patch is NOT applied. Either `patch-package` did not run (the root '
      + 'postinstall is missing or was skipped) or the package was replaced by a version whose file '
      + 'no longer matches patches/@react-pdf+textkit+7.0.1.patch. Until it is reapplied, the Arabic '
      + 'invoice prints الصفي for الصافي.',
    ).toBe(true);
  });

  it('draws the pair adjustment before the pair, not after it', async () => {
    const doc = h(Document, null, h(Page, { size: 'A4', style: { padding: 60 } },
      h(Text, { style: { fontFamily: FONT_FAMILY, fontSize: 36 } }, 'الصافي')));
    const buffer = Buffer.from(await (await pdf(doc).toBlob()).arrayBuffer());
    const signature = drawnRuns(buffer).map((run) => run.text).join(' | ');

    // Measured shape with the patch in place. Without it the same word draws as
    // `<0001> 0 | <0002> 199 | <000300040005> 0 <0006> 0` — the 199 spent on the glyph after
    // the ف, which is the alef, which is why the alef disappears. The glyph numbers are
    // react-pdf's own subset ids for this exact document, so a change here means the patch is
    // gone or the renderer moved; either way the label needs looking at again.
    expect(
      signature,
      'The RTL pair adjustment is being spent on the wrong glyph again: the word drew as '
      + `\`${signature}\`, not the patched shape. The textkit patch is not in effect (see `
      + 'patches/@react-pdf+textkit+7.0.1.patch) or the renderer changed under it. Until it is '
      + 'back, الصافي prints as الصفي.',
    ).toBe('<0001> 0 | <0002> 0 | <0003> 199 <00040005> 0 <0006> 0');
  });
});
