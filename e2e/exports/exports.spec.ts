import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checks, CHECK_NAMES } from './lib/checks';
import { parsePdf, type ParsedPdf } from './lib/pdf';
import type { Lang } from './lib/spec';
import { REGISTRY } from './registry';
import { gapFor } from './known-gaps';
import { outDirName } from './groups';

/**
 * 062 export harness, layer A (Amendment A5): every PDF export x {en, ar}, built by the real report components under node (`build/run-build.mjs`, run by the global setup) and then
 * read back. One test per check, so a failure names the export, the language and the check; a known gap (known-gaps.ts) is declared as an expected failure, which makes a gap that
 * has been closed fail the run until its line is deleted. A last test per export renders page 1 in Chromium's PDF viewer and compares it with the approved snapshot
 * (`npx playwright test -c exports/exports.config.ts --update-snapshots` approves a change).
 */
const out = path.join(import.meta.dirname, outDirName());
const LANGS: Lang[] = ['en', 'ar'];

const VIEWPORT = { A4: { width: 850, height: 1200 }, A5: { width: 620, height: 880 }, ticket: { width: 420, height: 1500 } } as const;

for (const spec of REGISTRY) {
  for (const lang of LANGS) {
    test.describe(`${spec.id} [${lang}]`, () => {
      const file = path.join(out, `${spec.id}.${lang}.pdf`);
      let parsed: ParsedPdf;
      test.beforeAll(async () => {
        parsed = await parsePdf(new Uint8Array(readFileSync(file)));
      });

      for (const name of CHECK_NAMES) {
        test(name, async () => {
          const gap = gapFor(spec.id, lang, name);
          test.fail(!!gap, gap ? `known gap, closed by tranche ${gap.tranche}: ${gap.reason}` : undefined);
          const problems = checks[name](parsed, { spec, lang, file });
          expect(problems, problems.join('\n')).toEqual([]);
        });
      }

      test('page 1 snapshot', async ({ page }, testInfo) => {
        // #473: the approved images are held to the same list as the checks. A page whose layout changed on purpose has
        // to say so in `known-gaps.ts` with a reason, and the entry is deleted (not the test) once the image is approved
        // again - a failing snapshot that is silently re-approved is how a footer goes missing without anyone noticing.
        const gap = gapFor(spec.id, lang, 'page 1 snapshot');
        test.fail(!!gap, gap ? `known gap, closed by tranche ${gap.tranche}: ${gap.reason}` : undefined);
        await page.setViewportSize(VIEWPORT[spec.size]);
        await page.goto(`${pathToFileURL(file).href}#page=1&view=FitH&toolbar=0&navpanes=0`);
        await page.waitForTimeout(1500);
        const image = await page.screenshot();
        await testInfo.attach(`${spec.id}.${lang}.png`, { body: image, contentType: 'image/png' });
        // #483: the ratio is a fraction of the whole sheet, and a sheet is mostly white. On 2026-12-23 the four invoice
        // page-one images differed by 0.16% to 0.43% - 4,073 / 1,624 / 3,178 / 4,398 pixels - because the footer had gone
        // from one line to three, and all four passed. That is why a change of this size on an invoice page is a defect
        // while the same size elsewhere may not be: an invoice's lower band carries the clinic's identity, its address and
        // how to pay it, so a few thousand pixels there is a whole line of a document the patient takes away, whereas the
        // same few thousand pixels in a chart or a table body is usually one row shifting by a fraction of a point.
        //
        // Those lines are asserted as numbers now (`blocks` in the registry), which is the instrument for "a block moved";
        // this ratio stays the instrument for "the page rearranged". Do not loosen it to clear a red - if a page changed on
        // purpose, its blocks move with it and its image is re-approved deliberately, with the diff looked at.
        expect(image).toMatchSnapshot(`${spec.id}.${lang}.png`, { maxDiffPixelRatio: 0.02 });
      });

      // Pages 2 and beyond (#463 follow-up): this suite compared page 1 of every document and no other page, so a change confined to
      // a continuation sheet - a repeated table header, a page height, the footer band - moved no snapshot and tripped no check that
      // could see it. Three changes shipped that way in one night. The documents that have a second sheet declare it in the registry
      // (`pages`), measured on the rendered PDF, and these hold the pages that were invisible.
      for (let pageNumber = 2; pageNumber <= (spec.pages ?? 1); pageNumber += 1) {
        test(`page ${pageNumber} snapshot`, async ({ page }, testInfo) => {
          await page.setViewportSize(VIEWPORT[spec.size]);
          await page.goto(`${pathToFileURL(file).href}#page=${pageNumber}&view=FitH&toolbar=0&navpanes=0`);
          await page.waitForTimeout(1500);
          const image = await page.screenshot();
          await testInfo.attach(`${spec.id}.${lang}.p${pageNumber}.png`, { body: image, contentType: 'image/png' });
          expect(image).toMatchSnapshot(`${spec.id}.${lang}.p${pageNumber}.png`, { maxDiffPixelRatio: 0.02 });
        });
      }
    });
  }
}
