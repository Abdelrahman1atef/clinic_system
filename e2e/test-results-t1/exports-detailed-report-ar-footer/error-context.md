# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: exports.spec.ts >> detailed-report [ar] >> footer
- Location: exports\exports.spec.ts:33:9

# Error details

```
Error: page 1: the footer does not name the clinic
page 1: the footer has no "page x of y"
page 1: the footer does not name the printing user
page 2: no footer

expect(received).toEqual(expected) // deep equality

- Expected  - 1
+ Received  + 6

- Array []
+ Array [
+   "page 1: the footer does not name the clinic",
+   "page 1: the footer has no \"page x of y\"",
+   "page 1: the footer does not name the printing user",
+   "page 2: no footer",
+ ]
```

# Test source

```ts
  1  | import { test, expect } from '@playwright/test';
  2  | import { readFileSync } from 'node:fs';
  3  | import path from 'node:path';
  4  | import { pathToFileURL } from 'node:url';
  5  | import { checks, CHECK_NAMES } from './lib/checks';
  6  | import { parsePdf, type ParsedPdf } from './lib/pdf';
  7  | import type { Lang } from './lib/spec';
  8  | import { REGISTRY } from './registry';
  9  | import { gapFor } from './known-gaps';
  10 | import { outDirName } from './groups';
  11 | 
  12 | /**
  13 |  * 062 export harness, layer A (Amendment A5): every PDF export x {en, ar}, built by the real report components under node (`build/run-build.mjs`, run by the global setup) and then
  14 |  * read back. One test per check, so a failure names the export, the language and the check; a known gap (known-gaps.ts) is declared as an expected failure, which makes a gap that
  15 |  * has been closed fail the run until its line is deleted. A last test per export renders page 1 in Chromium's PDF viewer and compares it with the approved snapshot
  16 |  * (`npx playwright test -c exports/exports.config.ts --update-snapshots` approves a change).
  17 |  */
  18 | const out = path.join(import.meta.dirname, outDirName());
  19 | const LANGS: Lang[] = ['en', 'ar'];
  20 | 
  21 | const VIEWPORT = { A4: { width: 850, height: 1200 }, A5: { width: 620, height: 880 }, ticket: { width: 420, height: 1100 } } as const;
  22 | 
  23 | for (const spec of REGISTRY) {
  24 |   for (const lang of LANGS) {
  25 |     test.describe(`${spec.id} [${lang}]`, () => {
  26 |       const file = path.join(out, `${spec.id}.${lang}.pdf`);
  27 |       let parsed: ParsedPdf;
  28 |       test.beforeAll(async () => {
  29 |         parsed = await parsePdf(new Uint8Array(readFileSync(file)));
  30 |       });
  31 | 
  32 |       for (const name of CHECK_NAMES) {
  33 |         test(name, async () => {
  34 |           const gap = gapFor(spec.id, lang, name);
  35 |           test.fail(!!gap, gap ? `known gap, closed by tranche ${gap.tranche}: ${gap.reason}` : undefined);
  36 |           const problems = checks[name](parsed, { spec, lang });
> 37 |           expect(problems, problems.join('\n')).toEqual([]);
     |                                                 ^ Error: page 1: the footer does not name the clinic
  38 |         });
  39 |       }
  40 | 
  41 |       test('page 1 snapshot', async ({ page }, testInfo) => {
  42 |         await page.setViewportSize(VIEWPORT[spec.size]);
  43 |         await page.goto(`${pathToFileURL(file).href}#page=1&view=FitH&toolbar=0&navpanes=0`);
  44 |         await page.waitForTimeout(1500);
  45 |         const image = await page.screenshot();
  46 |         await testInfo.attach(`${spec.id}.${lang}.png`, { body: image, contentType: 'image/png' });
  47 |         expect(image).toMatchSnapshot(`${spec.id}.${lang}.png`, { maxDiffPixelRatio: 0.02 });
  48 |       });
  49 |     });
  50 |   }
  51 | }
  52 | 
```