// 062 export harness: bundle the builders of the run's groups with esbuild and build every PDF of the matrix under node.
//   node exports/build/run-build.mjs [id ...]      (run from e2e/; writes exports/.out[-<run>]/<id>.<lang>.pdf and a manifest.json beside them)
// Environment: HARNESS_GROUPS=money,visit (default: all groups), HARNESS_RUN=<name> (a private output folder, so two sessions never delete each other's PDFs).
import { build } from 'esbuild';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const exportsDir = path.resolve(here, '..');
const root = path.resolve(exportsDir, '..', '..');
const run = process.env.HARNESS_RUN ?? '';
const out = path.join(exportsDir, run ? `.out-${run}` : '.out');
const suffix = run ? `-${run}` : '';
const bundle = path.join(exportsDir, '.build', `entry${suffix}.mjs`);
const entry = path.join(exportsDir, '.build', `entry${suffix}.tsx`);
const posix = (p) => p.split(path.sep).join('/');

// the entry is generated for the groups of this run, so a half-written group of someone else's never reaches the bundle
const groups = (process.env.HARNESS_GROUPS ?? 'visit,money,clinical,shared').split(',').map((g) => g.trim()).filter(Boolean);
mkdirSync(path.dirname(entry), { recursive: true });
writeFileSync(
  entry,
  [
    `import { preparePrint } from '${posix(here)}/common';`,
    ...groups.map((g, i) => `import { builders as g${i} } from '${posix(here)}/groups/${g}';`),
    `export { preparePrint };`,
    `export const builders = { ${groups.map((_g, i) => `...g${i}`).join(', ')} };`,
    '',
  ].join('\n')
);

process.env.HARNESS_ROOT = root;
await build({
  entryPoints: [entry],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'esm',
  // the packages are resolved from the repository's node_modules at run time; only the repository's own source is bundled
  packages: 'external',
  jsx: 'automatic',
  loader: { '.json': 'json' },
  define: { 'import.meta.env': JSON.stringify({ MODE: 'test', DEV: false, PROD: true, VITE_API_URL: '/' }) },
  // `@client/...` is the client's source (report components, their fixtures): groups import it by that name, wherever they sit
  alias: { '@client': path.join(root, 'client', 'src') },
  absWorkingDir: root,
  logLevel: 'warning',
});

const { builders, preparePrint } = await import(pathToFileURL(bundle).href);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const only = process.argv.slice(2);
const manifest = [];
for (const id of Object.keys(builders)) {
  if (only.length > 0 && !only.includes(id)) continue;
  for (const lang of ['en', 'ar']) {
    const file = `${id}.${lang}.pdf`;
    try {
      await preparePrint(lang);
      writeFileSync(path.join(out, file), await builders[id](lang));
      manifest.push({ id, lang, file });
    } catch (error) {
      manifest.push({ id, lang, file, error: String(error?.stack ?? error) });
    }
  }
}
// FR-071: documents built OVERLAPPING and in the reverse order of the run above (a double click, a bulk print) through the same production path: sequence.spec.ts compares their text
// with the first build's. The prescription is in on purpose: a lost letter in a drug name matters most there.
const BURST = ['prescription', 'ticket', 'statement', 'cash-summary', 'business-report-revenue', 'invoice', 'medical-report'].filter((id) => id in builders && (only.length === 0 || only.includes(id)));
// the print context (clinic, user, labels) is the app's one interface language, so the overlap is within one language at a time
const burstFiles = [];
for (const lang of ['ar', 'en']) {
  await preparePrint(lang);
  burstFiles.push(
    ...(await Promise.all(
      BURST.slice().reverse().map(async (id) => {
        const file = `burst-${id}.${lang}.pdf`;
        try {
          writeFileSync(path.join(out, file), await builders[id](lang));
          return { id, lang, file };
        } catch (error) {
          return { id, lang, file, error: String(error?.stack ?? error) };
        }
      })
    ))
  );
}
writeFileSync(path.join(out, 'burst.json'), JSON.stringify(burstFiles, null, 2));
writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`built ${manifest.filter((m) => !m.error).length} of ${manifest.length} PDFs into ${out}`);
process.exit(0);
