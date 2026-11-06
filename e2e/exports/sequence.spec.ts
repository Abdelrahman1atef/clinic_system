import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parsePdf } from './lib/pdf';
import { checks } from './lib/checks';
import { REGISTRY } from './registry';
import { outDirName } from './groups';

/**
 * 062 FR-071: the text of a PDF never depends on what was built before it. The run builds the documents once in order and then again OVERLAPPING in the reverse order
 * (`build/run-build.mjs`, files `burst-<id>.<lang>.pdf`) through the production path (`renderPdfBlob`: queued, fonts reloaded per document). The burst copy of each document must
 * read back exactly like the first one and keep every letter in its text. Without the font reset the same documents lose different letters depending on the order.
 */
const out = path.join(import.meta.dirname, outDirName());
const burst: { id: string; lang: 'en' | 'ar'; file: string; error?: string }[] = existsSync(path.join(out, 'burst.json')) ? JSON.parse(readFileSync(path.join(out, 'burst.json'), 'utf8')) : [];

test('the burst was built (prescription, ticket, statement ... in both languages)', () => {
  test.skip(process.env.HARNESS_GROUPS !== undefined && !process.env.HARNESS_GROUPS.split(',').some((g) => ['visit', 'money'].includes(g.trim())), 'no document of the burst is in this run');
  expect(burst.length).toBeGreaterThan(0);
  expect(burst.filter((b) => b.error).map((b) => `${b.id} [${b.lang}]: ${(b.error ?? '').split(/\r?\n/)[0]}`)).toEqual([]);
});

for (const { id, lang, file } of burst) {
  test(`${id} [${lang}] reads back the same after overlapping builds in another order`, async () => {
    const first = await parsePdf(new Uint8Array(readFileSync(path.join(out, `${id}.${lang}.pdf`))));
    const again = await parsePdf(new Uint8Array(readFileSync(path.join(out, file))));
    expect(again.text).toEqual(first.text);
    const spec = REGISTRY.find((s) => s.id === id);
    if (spec) expect(checks.shaping(again, { spec, lang })).toEqual([]);
  });
}
