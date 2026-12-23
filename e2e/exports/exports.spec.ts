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
          const problems = checks[name](parsed, { spec, lang });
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
        expect(image).toMatchSnapshot(`${spec.id}.${lang}.png`, { maxDiffPixelRatio: 0.02 });
      });
    });
  }
}
