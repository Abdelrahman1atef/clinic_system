// 033 (LANDING §12; MVP v1.28 G31; plan *Performance Goals*): the home page's JavaScript budget, checked on every build.
// Walks what `dist/index.html` loads before any interaction — module scripts, island components and renderers, and their
// static imports, recursively — and fails above 90 KB gzip. Chunks reached only through a dynamic `import()` (the
// journey's explorer, scenes, status screen and tour) load on demand; each must stay at or under 35 KB gzip.
// 036 (MVP v1.32 G33; research R7): the body explorer's chunk (its closure) has its own, tighter limit of 15 KB gzip.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const dist = path.resolve(process.argv[2] ?? 'dist');
const HOME_LIMIT = 90 * 1024;
const CHUNK_LIMIT = 35 * 1024;
const EXPLORER_LIMIT = 15 * 1024;

const gzip = (file) => zlib.gzipSync(fs.readFileSync(file), { level: 9 }).length;
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
const local = (url) => (url.startsWith('/') && !url.startsWith('//') ? path.join(dist, url.split('?')[0]) : null);

const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const entries = new Set();
for (const re of [/<script[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g, /\bcomponent-url="([^"]+)"/g, /\brenderer-url="([^"]+)"/g, /<link[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+)"/g]) {
  for (const match of html.matchAll(re)) {
    const file = local(match[1]);
    if (file && fs.existsSync(file)) entries.add(file);
  }
}
// Astro's island loader is inline; its imports appear as `import("/_astro/…")` in an inline module.
for (const match of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) {
  for (const imp of match[1].matchAll(/\bimport\s*["'](\/[^"']+\.js)["']/g)) {
    const file = local(imp[1]);
    if (file && fs.existsSync(file)) entries.add(file);
  }
}

// Vite writes specifiers with any quote, backticks included.
const STATIC = /\b(?:import|export)\s*(?:[^"'`();]*?\bfrom\s*)?["'`](\.{1,2}\/[^"'`]+\.js|\/[^"'`]+\.js)["'`]/g;
const DYNAMIC = /\bimport\(\s*["'`](\.{1,2}\/[^"'`]+\.js|\/[^"'`]+\.js)["'`]\s*\)/g;
const resolve = (from, spec) => (spec.startsWith('/') ? path.join(dist, spec) : path.resolve(path.dirname(from), spec));

const initial = new Set();
const lazy = new Set();
const visit = (file) => {
  if (initial.has(file) || !fs.existsSync(file)) return;
  initial.add(file);
  const code = fs.readFileSync(file, 'utf8');
  for (const m of code.matchAll(STATIC)) visit(resolve(file, m[1]));
  for (const m of code.matchAll(DYNAMIC)) lazy.add(resolve(file, m[1]));
};
for (const entry of entries) visit(entry);

if (initial.size === 0) {
  console.error('check-budget: no JavaScript found for dist/index.html — is the build complete?');
  process.exit(1);
}

const total = [...initial].reduce((sum, file) => sum + gzip(file), 0);
// An on-demand chunk costs itself plus whatever it imports that the home page has not loaded already.
const closure = (file, seen = new Set()) => {
  if (seen.has(file) || initial.has(file) || !fs.existsSync(file)) return seen;
  seen.add(file);
  for (const m of fs.readFileSync(file, 'utf8').matchAll(STATIC)) closure(resolve(file, m[1]), seen);
  return seen;
};
const onDemand = [...lazy]
  .filter((file) => !initial.has(file) && fs.existsSync(file))
  .map((file) => ({ file: path.relative(dist, file).split(path.sep).join('/'), size: [...closure(file)].reduce((sum, f) => sum + gzip(f), 0) }));
const heavy = onDemand.filter((c) => c.size > CHUNK_LIMIT);
const explorer = onDemand.filter((c) => path.basename(c.file).startsWith('BodyExplorer'));

console.log(`check-budget: home JS ${kb(total)} gzip over ${initial.size} files (limit ${kb(HOME_LIMIT)})`);
for (const c of onDemand.sort((a, b) => b.size - a.size).slice(0, 8)) console.log(`  on demand ${c.file} ${kb(c.size)}`);
for (const c of explorer) console.log(`check-budget: body explorer ${c.file} ${kb(c.size)} (limit ${kb(EXPLORER_LIMIT)})`);

let failed = false;
if (total > HOME_LIMIT) {
  console.error(`check-budget: the home page loads ${kb(total)} of JavaScript, over the ${kb(HOME_LIMIT)} budget`);
  failed = true;
}
for (const c of heavy) {
  console.error(`check-budget: ${c.file} is ${kb(c.size)}, over the ${kb(CHUNK_LIMIT)} on-demand chunk budget`);
  failed = true;
}
if (explorer.length === 0) {
  console.error('check-budget: no BodyExplorer chunk found — the explorer limit cannot be checked');
  failed = true;
}
for (const c of explorer.filter((e) => e.size > EXPLORER_LIMIT)) {
  console.error(`check-budget: ${c.file} is ${kb(c.size)}, over the ${kb(EXPLORER_LIMIT)} body explorer budget`);
  failed = true;
}
process.exit(failed ? 1 : 0);
