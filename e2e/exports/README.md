# Export harness (feature 062, layer A)

Builds every PDF the system produces in **English and Arabic** with the real report components, reads each file back with pdf.js and checks it, then compares page 1 with an approved image. No docker, no database, no app.

```
cd e2e
npx playwright test -c exports/exports.config.ts                     # the whole matrix
HARNESS_GROUPS=money HARNESS_RUN=money npx playwright test -c exports/exports.config.ts --output test-results-money --reporter=line
npx playwright test -c exports/exports.config.ts --update-snapshots   # approve the page-1 images that changed
npx playwright show-report exports/report                             # the HTML report, page images per export and language
```

`HARNESS_GROUPS` limits the run to some groups (`visit`, `money`, `clinical`; default all), `HARNESS_RUN=<name>` gives the run a private output folder (`exports/.out-<name>`), so two people never delete each other's PDFs. Always give your own `--output` folder too.

## In CI

`.github/workflows/exports.yml` runs this matrix on a pull request and on a push to master, when a change touches a
printed page - the report components, the prescription labels, the locale files, the fonts, the print standard - or the
harness itself. It is path-filtered on purpose: 31 documents in both languages is 62 PDFs and about four minutes, which
belongs on the changes that can move a page and not on every pull request. The job's summary names the documents that
changed and the checks `known-gaps.ts` is holding open, so a red check says what to look at without opening the log.

**Getting a page out of CI.** Every run uploads the rendered pages as the `exports-pages` artifact, green or red. When a layout
change legitimately alters a page, dispatch the workflow by hand with `update_snapshots` set - it runs the harness with
`--update-snapshots`, which is this harness's own approval path, and the artifact then holds the new PNGs to download, look at
and commit. The check does not loosen: the 2% tolerance and every assertion are unchanged, and a regenerated image still has to
be looked at by a person before it is committed.

Node 24 is pinned in that workflow rather than read from `.nvmrc`: Node 22 produces false failures on this harness (#473).

## How it works

1. `build/run-build.mjs` generates an entry for the groups of the run, bundles it with esbuild (`@client/...` = `client/src/...`) and builds each PDF under node. Builders live in `build/groups/<group>.tsx` (`Record<exportId, (lang) => Promise<Uint8Array>>`); the Cairo fonts are read from `packages/ui/fonts`.
2. `exports.spec.ts` reads each PDF with `lib/pdf.ts` (pdf.js: text with positions, page sizes, fonts) and runs every check of `lib/checks.ts` as its own test: `fields`, `identifiers`, `size`, `layout`, `footer`, `letterhead`, `direction`, `columns`, `digits`, `shaping`, `rawkeys`, `dates`, `marks`, `forbidden`; then a page-1 snapshot (Chromium's PDF viewer).
3. What an export promises is in `registry/<group>.ts` (an `ExportSpec`, see `lib/spec.ts`). The text lists are the fixture's own values.
4. `known-gaps.ts` (one file per group in `gaps/`) lists the checks that are KNOWN not to pass yet, each with the tranche that closes it. A failure not on the list fails the run, and a listed check that now passes fails it too ("expected to fail but passed"): the list only shrinks, and ends empty.

## Add an export

1. A builder in your group file that builds the PDF with the real `build...Blob` of the report and a fixture (plain data typed with the client's API types; reuse `client/src/test/**` fixtures where they exist, or write one under `fixtures/`).
2. A spec in `registry/<group>.ts`: page size, direction (`language` = the page follows the interface language, `bilingual` = both always), `required` text per language, `identifiers`, `samples` (a line and the margin it must sit against), `tables` (header cells in reading order), `footer`, `letterhead`, `pages`, `marks`, `forbidden`.
3. Run your group. Every failing check is either a real gap (add it to your gaps file with its tranche and a precise reason) or a mistake in your spec; a suspected mistake in the harness itself is reported, not worked around.

## Reading Arabic from a PDF

pdf.js returns Arabic as it was drawn: a lam-alef ligature or a joined pair can come out with its letters swapped ("المشرقة" reads "المرشقة"). So an Arabic needle is matched word by word by the *set* of letters of each word (`lib/text.ts` `skeleton`): it still catches a missing or foreign word. Order and joining are the snapshot's job.
