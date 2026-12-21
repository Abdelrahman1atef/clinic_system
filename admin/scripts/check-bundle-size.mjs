#!/usr/bin/env node
// 026 (US6/US7, R27, FR-040): fails the build when the SPA's first download — the entry chunk, every chunk it
// statically imports, and their CSS, all gzipped — exceeds the budget. Lazily-loaded chunks (Vite's
// `dynamicImports`) are not part of the first download and are deliberately not counted. Reads the build
// manifest produced by `vite.config.ts`'s `build.manifest = true`, so it only runs after `vite build`:
//
//   node scripts/check-bundle-size.mjs [--manifest dist/.vite/manifest.json] [--budget-kb <n>]
//
// With no `--budget-kb`, the budget is `bundleSizeBudgetKb` from `admin/package.json` (T066 lowers it there
// once the real first-load size is measured), falling back to 380 if that field is absent.
//
// #120: measured 155.0 KB on 2026-12-20, when every page but the sign-in form became a route-level chunk. The budget
// is 165 KB, so ordinary work has 10 KB of room and putting one page back into the first download trips the check.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const DEFAULT_BUDGET_KB = 380;

/** Pure: the manifest keys reachable from an entry via static imports only (its `file` + any `css`). */
export function collectInitialFiles(manifest) {
  const files = new Set();
  const visited = new Set();

  const visit = (key) => {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    if (!chunk) return;
    if (chunk.file) files.add(chunk.file);
    for (const cssFile of chunk.css ?? []) files.add(cssFile);
    for (const importedKey of chunk.imports ?? []) visit(importedKey);
    // chunk.dynamicImports is deliberately not followed — those are route-level lazy chunks, loaded later.
  };

  for (const [key, chunk] of Object.entries(manifest)) {
    if (chunk.isEntry) visit(key);
  }
  return files;
}

/** Pure: gzip size in bytes, matching the compression a browser actually receives over HTTP. */
export function gzipSize(buffer) {
  return zlib.gzipSync(buffer).length;
}

/** `readFile` is injectable so tests can measure a fixture manifest without real files on disk. */
export function measureBundle({ manifest, distRoot, readFile = (file) => fs.readFileSync(file) }) {
  const files = [...collectInitialFiles(manifest)].sort();
  const sizes = files.map((file) => ({ file, bytes: gzipSize(readFile(path.join(distRoot, file))) }));
  const totalBytes = sizes.reduce((sum, { bytes }) => sum + bytes, 0);
  return { files: sizes, totalBytes };
}

function readPackageBudgetKb(cwd) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
    if (typeof pkg.bundleSizeBudgetKb === 'number') return pkg.bundleSizeBudgetKb;
  } catch {
    // fall through to the default
  }
  return DEFAULT_BUDGET_KB;
}

function parseArgs(argv, cwd) {
  const manifestIdx = argv.indexOf('--manifest');
  const manifestPath = manifestIdx >= 0 ? argv[manifestIdx + 1] : path.join('dist', '.vite', 'manifest.json');
  const budgetIdx = argv.indexOf('--budget-kb');
  const budgetKb = budgetIdx >= 0 ? Number(argv[budgetIdx + 1]) : readPackageBudgetKb(cwd);
  return { manifestPath, budgetKb };
}

function main() {
  const cwd = process.cwd();
  const { manifestPath, budgetKb } = parseArgs(process.argv.slice(2), cwd);

  if (!fs.existsSync(manifestPath)) {
    console.error(`check-bundle-size: no manifest at ${manifestPath} — run \`vite build\` first.`);
    process.exitCode = 1;
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const distRoot = path.dirname(path.dirname(path.resolve(manifestPath)));
  const { files, totalBytes } = measureBundle({ manifest, distRoot });
  const totalKb = totalBytes / 1024;
  const budgetBytes = budgetKb * 1024;

  console.log('check-bundle-size: first-download files (gzip):');
  for (const { file, bytes } of files) {
    console.log(`  ${(bytes / 1024).toFixed(1).padStart(7)} KB  ${file}`);
  }
  console.log(`check-bundle-size: total ${totalKb.toFixed(1)} KB, budget ${budgetKb} KB.`);

  if (totalBytes > budgetBytes) {
    console.error(
      `check-bundle-size: ${totalKb.toFixed(1)} KB exceeds the ${budgetKb} KB budget by ` +
        `${(totalKb - budgetKb).toFixed(1)} KB.`,
    );
    process.exitCode = 1;
  }
}

const isMain = (() => {
  try {
    return fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
  } catch {
    return false;
  }
})();

if (isMain) {
  main();
}
