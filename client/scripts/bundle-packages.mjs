#!/usr/bin/env node
// 079 (WP-03 T128) / #563: which packages the clinic app's bundle contains, read from the module ids the bundler kept.
//
// The app has no `node_modules` in the installation: its dependencies are compiled into `dist/assets`, so a notices file built from the payload's
// `server\node_modules` alone would leave out every package the browser actually runs. The bundle is the only place that list exists, and the
// bundler is the only thing that knows it, so `client/vite.config.ts` calls this with the ids of the build and writes the result to
// `dist/licenses/bundle-packages.json`, which `scripts/third-party-notices.mjs` reads.
//
// It lives here rather than inside the Vite plugin so the rules below can be held by a test without a build: they are the part that is wrong in a way
// nothing notices - a list that is short of a package still produces a plausible notices file.

import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

const manifestOf = (dir) => {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
};

/**
 * The packages behind a set of bundled module ids.
 *
 * @param {Iterable<string>} ids module ids as the bundler reports them
 * @param {{ root: string, repoRoot?: string }} options `root` is the app directory (`client/`), the base a relative id is resolved against;
 *   `repoRoot` is the repository, so a recorded directory travels as a relative path rather than carrying the build machine's layout into a file
 *   that ships.
 * @returns {{ packages: { name: string, version: string, dir: string }[], firstParty: string[] }}
 */
export function collectBundlePackages(ids, { root, repoRoot = root }) {
  const recordedDir = (dir) => {
    const path = relative(repoRoot, dir).split(/[\\/]/).join('/');
    return path === '' || path.startsWith('..') ? dir : path;
  };
  /**
   * A module id as a filesystem path. Rolldown hands these over in whatever form it resolved them: absolute on one platform, `file://` or
   * root-relative on another, and always with a query on the ones it versioned. The walk below only works on a real absolute path, so this
   * makes one - and it is the reason the third-party test below does not split on `sep`, which is `\\` on Windows and would never match a
   * module id that arrived with forward slashes.
   */
  const pathOf = (id) => {
    let path = id.split('?')[0];
    if (path.startsWith('file://')) {
      path = decodeURIComponent(path.slice('file://'.length));
      if (/^\/[A-Za-z]:[\\/]/.test(path)) path = path.slice(1);
    }
    return isAbsolute(path) ? path : resolve(root, path);
  };
  /**
   * The package a module belongs to.
   *
   * A published package can ship private entry points of its own - `write-excel-file` carries `browser/`, `node/`,
   * `utility/` and `universal/`, each with a manifest that says `"private": true` and a name of
   * `write-excel-file/browser`. npm never publishes a private manifest, so inside an installed tree it is a subdirectory
   * marker rather than a dependency: counting one attributes the owner's code to a package that does not exist and then
   * fails the notices run over a package that has nothing wrong with it (#563).
   *
   * That reading is bounded by the tree it sits in. A private manifest is skipped only while a non-private package sits
   * above it in the same `node_modules` tree; a private package that is itself the installed directory keeps its own
   * identity, and first-party code is never skipped at all - a workspace package is usually private, and it is still the
   * package its modules belong to.
   */
  const nearestManifest = (start) => {
    for (let dir = start; ; dir = dirname(dir)) {
      if (existsSync(join(dir, 'package.json'))) {
        const manifest = manifestOf(dir);
        if (manifest) return { dir, manifest };
      }
      if (dirname(dir) === dir) return null;
    }
  };
  const packageOf = (id) => {
    const start = dirname(pathOf(id));
    if (!start.split(/[\\/]/).includes('node_modules')) return nearestManifest(start);
    let candidate = null;
    for (let dir = start; ; dir = dirname(dir)) {
      if (existsSync(join(dir, 'package.json'))) {
        const manifest = manifestOf(dir);
        if (manifest) {
          if (manifest.private !== true) return { dir, manifest };
          if (!candidate) candidate = { dir, manifest };
        }
      }
      // The edge of this installed tree: nothing above it is part of the same dependency.
      if (basename(dir) === 'node_modules' || dirname(dir) === dir) break;
    }
    return candidate;
  };

  const packages = new Map();
  const firstParty = new Set();
  for (const id of ids) {
    if (!id || id.startsWith('\0') || id.startsWith('virtual:')) continue;
    const owner = packageOf(id);
    if (!owner) continue;
    const name = typeof owner.manifest.name === 'string' ? owner.manifest.name : '';
    if (!name) continue;
    if (!owner.dir.split(/[\\/]/).includes('node_modules')) {
      firstParty.add(name);
      continue;
    }
    const version = typeof owner.manifest.version === 'string' ? owner.manifest.version : '';
    // #563: the key is name AND version, not the name. Two copies of one package can be in the tree at once - a nested 0.0.8 under a dependent and a
    // 1.5.1 at the top - and both can be in the bundle. Keyed by name alone the second copy overwrote the first, so the notices file named one version
    // and quoted one directory for code that shipped twice. The directory is recorded for the same reason: the notices quote the licence of the code
    // that is actually in the bundle, and a lookup by name finds whichever copy sits at the top of the tree.
    packages.set(`${name}@${version}`, { name, version, dir: recordedDir(owner.dir) });
  }

  return {
    packages: [...packages.values()].sort((a, b) => (a.name === b.name ? a.version.localeCompare(b.version) : a.name.localeCompare(b.name))),
    firstParty: [...firstParty].sort(),
  };
}
