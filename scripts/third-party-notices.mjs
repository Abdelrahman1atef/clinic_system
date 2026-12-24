#!/usr/bin/env node
/**
 * Third-party notices for the installation a clinic receives.
 *
 * 079 (WP-03 T128, `specs/079-hybrid-local-first/work-packages/wp-03/manifest.md` §6.8 and §7): the product ships third-party code and, until this
 * script existed, carried one notice file for one piece of borrowed artwork. Every other package's licence travelled only as that package's own
 * `LICENSE` file inside `payload\server\node_modules`, and the clinic app's dependencies travelled as compiled bytes in a bundle with no notice of
 * their own at all.
 *
 * What this reads, and why it is the tree and not the lockfile: a lockfile is a record of what an install was asked for. The artifact is what
 * `npm ci --omit=dev` actually put in `payload\server\node_modules`, after the prune in `build-payload.ps1` took the test folders out of it, and what
 * the client build actually bundled. A notice generated from the lockfile would describe an install that may not be the one in the setup; this reads
 * the folders and the bundle manifest that are in it.
 *
 * What it writes: one entry per package - its version, the licence its own `package.json` declares, and the licence text from its own licence file,
 * verbatim. Where a package carries no licence file, the entry says so; nothing is written from memory, from a licence name, or from the SPDX
 * identifier. The one exception is a text the repository keeps on purpose (`scripts/notices/`), which is quoted from that checked-in file, with the
 * file, its digest and where it came from named in the entry - because a package that ships LGPL code and no LGPL text leaves nothing else to quote.
 *
 * What it does not do: draw a conclusion. It records what ships and what each package says about its licence. Whether that is enough, and what else a
 * distributor owes, is the owner's and his adviser's call; the file says as much in its own header.
 *
 * Run it from the repository root:
 *
 *     node scripts/third-party-notices.mjs --payload <payload dir> --out <file>
 *     node scripts/third-party-notices.mjs --payload <payload dir> --out <file> --check
 *
 * `--payload` is the directory `build-payload.ps1` assembles; the script reads `<payload>/server/node_modules` and, when `--bundle` is given, the
 * package list the client build recorded. `--check` compares what it would write with the file already at `--out` and exits 1 when they differ, which
 * is how a notices file that has fallen behind its tree is caught rather than trusted.
 *
 * Exit codes: 0 when the notices are complete, 1 when something in the tree cannot be stated - a package with neither a licence field nor a licence
 * file, a bundle entry whose version is not the installed one, a vendored text whose digest has changed - or when `--check` finds drift.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = resolve(HERE, '..');

/** `LICENSE`, `LICENCE.md`, `LICENSE-MIT`, `COPYING.LESSER`, `NOTICE.txt`, `UNLICENSE`: a package's own statement of its terms, in any spelling npm
 *  packages use. Directories named `license` (a folder of texts, which some packages ship) are walked one level by `licenceFilesOf`. */
const LICENCE_FILE = /^(licen[cs]e|copying|notice|unlicen[cs]e)([-._][a-z0-9._-]*)?$/i;

const lineCount = (text) => text.split('\n').length;

/** A text file as it is on disk, with CRLF folded to LF so the notices file is one line-ending convention. Nothing else is changed: not whitespace,
 *  not spelling, not the licence's own "END OF TERMS" trailer. The folding is stated in the entry that carries the text. */
function readText(file) {
  return readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/\s+$/, '\n');
}

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function readJson(file) {
  const raw = readFileSync(file, 'utf8');
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`${file} is not JSON: ${error.message}`);
  }
}

/** The licence a package declares, as it declares it. `license` is the current field; `licenses` is the deprecated array npm still reads. */
export function declaredLicence(manifest) {
  if (typeof manifest.license === 'string' && manifest.license.trim() !== '') return manifest.license.trim();
  if (manifest.license && typeof manifest.license === 'object' && typeof manifest.license.type === 'string') return manifest.license.type.trim();
  if (Array.isArray(manifest.licenses)) {
    const types = manifest.licenses.map((entry) => (entry && typeof entry.type === 'string' ? entry.type.trim() : '')).filter(Boolean);
    if (types.length > 0) return types.join(' OR ');
  }
  return null;
}

/**
 * Every package in a `node_modules` tree, at any depth.
 *
 * Three shapes have to be found and are the reason this is a walk rather than a directory listing: a scoped package (`@scope/name`, one folder
 * deeper), a package with its own nested `node_modules` (npm nests when two versions of one dependency meet), and a package that is both. `.bin` and
 * `.cache` are not packages. A directory holding a `package.json` is a package; the walk continues inside it for a nested tree either way.
 */
export function findPackages(modulesRoot) {
  if (!existsSync(modulesRoot)) throw new Error(`${modulesRoot} is not there: there is no installed tree to read`);
  const packages = [];
  const visited = new Set();
  const walk = (dir) => {
    if (visited.has(dir)) return;
    visited.add(dir);
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      if (entry.name === '.bin' || entry.name === '.cache' || entry.name === '.package-lock.json') continue;
      const child = join(dir, entry.name);
      if (entry.name.startsWith('@')) {
        walk(child);
        continue;
      }
      const manifestPath = join(child, 'package.json');
      if (existsSync(manifestPath)) {
        const manifest = readJson(manifestPath);
        packages.push({
          dir: child,
          name: typeof manifest.name === 'string' ? manifest.name : entry.name,
          version: typeof manifest.version === 'string' ? manifest.version : '',
          declared: declaredLicence(manifest),
          repository: repositoryOf(manifest),
          homepage: typeof manifest.homepage === 'string' ? manifest.homepage : '',
        });
      }
      const nested = join(child, 'node_modules');
      if (existsSync(nested)) walk(nested);
    }
  };
  walk(modulesRoot);
  return packages;
}

function repositoryOf(manifest) {
  const repository = manifest.repository;
  if (typeof repository === 'string') return repository;
  if (repository && typeof repository === 'object' && typeof repository.url === 'string') return repository.url;
  return '';
}

/**
 * The licence files a package carries, in a stable order: the package's own root first, then a folder of texts (`license/`, `licenses/`) one level
 * down, which some packages ship instead of a file beside the manifest.
 */
export function licenceFilesOf(packageDir) {
  const files = [];
  let entries;
  try {
    entries = readdirSync(packageDir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isFile() && LICENCE_FILE.test(entry.name)) files.push(join(packageDir, entry.name));
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^licen[cs]es$/i.test(entry.name)) continue;
    const folder = join(packageDir, entry.name);
    let inner;
    try {
      inner = readdirSync(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const file of inner.sort((a, b) => a.name.localeCompare(b.name))) {
      if (file.isFile() && LICENCE_FILE.test(file.name)) files.push(join(folder, file.name));
    }
  }
  return files;
}

/** The checked-in texts this repository keeps for packages that ship a licence and no text for it. Each is verified against the digest recorded beside
 *  it before it is quoted, so a text that was edited (or replaced by a different version's) is a failure rather than a notice. */
export function vendoredTexts(root) {
  const file = join(root, 'scripts', 'notices', 'components.json');
  const config = readJson(file);
  const texts = new Map();
  for (const [licence, entry] of Object.entries(config.vendoredTexts ?? {})) {
    const path = join(root, 'scripts', 'notices', entry.file);
    if (!existsSync(path)) throw new Error(`${licence}: the checked-in text ${path} is not there`);
    const text = readText(path);
    const digest = sha256(text);
    if (entry.sha256 && entry.sha256 !== digest) {
      throw new Error(
        `${licence}: ${path} has digest ${digest} and scripts/notices/components.json records ${entry.sha256}. The text is no longer the one that was ` +
          'checked in, and quoting it would be quoting something nobody verified.',
      );
    }
    texts.set(licence, { ...entry, path, text, digest });
  }
  return { config, texts };
}

/** Packages that ship no licence text at all, with the reason, kept in the repository so that adding one is a reviewed line rather than a silent pass. */
export function exceptions(root) {
  const file = join(root, 'scripts', 'notices', 'exceptions.json');
  if (!existsSync(file)) return new Map();
  const list = readJson(file).packages ?? [];
  return new Map(list.map((entry) => [entry.package, entry]));
}

/**
 * The packages the clinic app's bundle contains, from the manifest the client build writes (`client/scripts/bundle-packages-plugin.mjs`).
 *
 * The bundle has no `node_modules` of its own - its dependencies are compiled into `dist\assets` - so their licence texts are read from the same
 * version as installed in the tree that built it. The version in the manifest and the version in the installed package are compared, and a difference
 * is a failure: a notice quoting 4.0.0's text beside 4.1.0's code is worse than no notice.
 */
export function bundledPackages(bundleFile, modulesRoots) {
  if (!existsSync(bundleFile)) throw new Error(`${bundleFile} is not there: the client build did not record the packages it bundled`);
  const manifest = readJson(bundleFile);
  const listed = Array.isArray(manifest.packages) ? manifest.packages : [];
  const firstParty = Array.isArray(manifest.firstParty) ? manifest.firstParty : [];
  return { listed, firstParty, builtFrom: manifest.builtFrom ?? '' , modulesRoots };
}

/**
 * Every installed package, by `name@version`, across the trees this build can read.
 *
 * A name alone is not enough: the tree holds two copies of the same package at different versions whenever a dependency pins its own (a nested
 * `base64-js@0.0.8` under a dependent and `1.5.1` at the top), and a workspace can have a copy the root does not (the app's own `axios`). The index is
 * keyed by both, so the search below can only ever find the version the bundle recorded.
 */
function installedIndex(modulesRoots) {
  const index = new Map();
  for (const modulesRoot of modulesRoots) {
    let packages = [];
    try {
      packages = findPackages(modulesRoot);
    } catch {
      continue;
    }
    for (const pkg of packages) {
      const key = `${pkg.name}@${pkg.version}`;
      if (!index.has(key)) index.set(key, pkg.dir);
    }
  }
  return index;
}

/**
 * Where a bundled package's licence text is read from: the directory the bundler recorded, and nothing else unless that directory is gone.
 *
 * The bundler records the directory each package's code actually came from (`client/vite.config.ts`), because the notices have to state the licence of
 * the code in the bundle - and a lookup by name finds whichever copy sits at the top of the tree, which is a different version's text. When the
 * recorded directory is absent, or no longer holds that name and version, the fallback is an exact `name@version` search, and the entry says it fell
 * back and why, so a reviewer can see that it did.
 */
function resolveInstalled(entry, index, root) {
  const recorded = typeof entry.dir === 'string' ? entry.dir.trim() : '';
  let why = '';
  if (recorded !== '') {
    const dir = isAbsolute(recorded) ? recorded : join(root, recorded);
    const manifestPath = join(dir, 'package.json');
    if (!existsSync(manifestPath)) {
      why = `the recorded directory ${recorded} is not there`;
    } else {
      const manifest = readJson(manifestPath);
      const name = typeof manifest.name === 'string' ? manifest.name : '';
      const version = typeof manifest.version === 'string' ? manifest.version : '';
      if (name === entry.name && version === entry.version) return { dir, from: 'the directory the bundler recorded' };
      why = `the recorded directory ${recorded} holds ${name || 'no name'}@${version || 'no version'}, not ${entry.name}@${entry.version}`;
    }
  } else {
    why = 'the bundle recorded no directory';
  }
  const found = index.get(`${entry.name}@${entry.version}`);
  if (!found) return { dir: '', from: '', why };
  return { dir: found, from: `found by searching the installed trees, because ${why}`, why };
}

function renderTextBlock(label, file, text, provenance) {
  const lines = [
    `    ${label}`,
    provenance ? `    ${provenance}` : null,
    `    ---- text begins (${lineCount(text)} lines, verbatim, line endings folded to LF) ----`,
    text.replace(/\n$/, ''),
    '    ---- text ends ----',
  ];
  return lines.filter((line) => line !== null).join('\n');
}

/**
 * The licence identifiers a package declares, one by one: `Apache-2.0 AND LGPL-3.0-or-later` is two licences, and each half may need its own text.
 * `WITH` exceptions and parentheses are kept as written rather than interpreted - this file quotes what the package says.
 */
export function licenceParts(declared) {
  if (!declared) return [];
  return declared
    .split(/\s+(?:AND|OR)\s+/i)
    .map((part) => part.trim().replace(/^[\(\[]|[\)\]]$/g, '').trim())
    .filter(Boolean);
}

function renderPackageEntry(pkg, options) {
  const { texts } = options;
  const out = [];
  const quoted = new Set();
  out.push(`${pkg.name} ${pkg.version}`.trim());
  out.push(`    Declared licence (the package's own package.json): ${pkg.declared ?? 'no licence field'}`);
  if (pkg.repository) out.push(`    Repository: ${pkg.repository}`);
  if (pkg.homepage && pkg.homepage !== pkg.repository) out.push(`    Homepage: ${pkg.homepage}`);
  if (pkg.foundIn) out.push(`    Read from: ${pkg.foundIn}`);
  const files = licenceFilesOf(pkg.dir);
  const shippedTexts = files.map((file) => ({ file, text: readText(file) }));
  if (files.length === 0) {
    out.push('    Licence files in the package: none.');
    out.push('    This package ships no licence file of its own, so this file states that and quotes nothing on its behalf unless');
    out.push('    a checked-in copy is named below, which this repository keeps for that licence and not the package.');
    const recorded = options.exceptions?.get(pkg.name);
    if (recorded) {
      out.push(`    Nothing can be quoted for this package. Reason recorded in scripts/notices/exceptions.json: ${recorded.reason}`);
      if (recorded.evidence) out.push(`    Where that was checked: ${recorded.evidence}`);
    }
  } else {
    out.push(`    Licence files in the package: ${files.map((file) => file.slice(pkg.dir.length + 1)).join(', ')}`);
    for (const { file, text } of shippedTexts) {
      out.push(renderTextBlock(`Licence text: ${file.slice(pkg.dir.length + 1)}`, file, text, null));
    }
  }
  // A declared licence whose text the package does not carry - `@img/sharp-win32-x64` says `Apache-2.0 AND LGPL-3.0-or-later` and ships the Apache
  // text alone - is the case this file exists for. The text is quoted from the checked-in copy, named and digested, never written from the identifier.
  for (const part of licenceParts(pkg.declared)) {
    const vendored = texts.get(part);
    if (!vendored) continue;
    if (shippedTexts.some(({ text }) => text.includes(vendored.title))) continue;
    out.push(
      renderTextBlock(
        `Licence text for ${part}: scripts/notices/${vendored.file}`,
        vendored.path,
        vendored.text,
        `The package does not carry this text. Checked-in copy, source ${vendored.source} (retrieved ${vendored.retrieved}); sha256 ${vendored.digest}.`,
      ),
    );
    quoted.add(part);
  }
  return { text: out.join('\n'), quoted };
}

/** A component that ships inside a package rather than as one: libvips inside `@img/sharp-win32-x64`. Its version is read from the carrier's own
 *  metadata (not from a DLL's file name, which is a build's choice of spelling), and its source location is a release that was checked to exist. */
function renderComponent(component, packages, options) {
  const carrier = packages.find((pkg) => pkg.name === component.shipsIn);
  if (!carrier) return null;
  const versionFile = join(carrier.dir, component.versionFrom.file);
  if (!existsSync(versionFile)) {
    throw new Error(`${component.name}: ${carrier.name} ships no ${component.versionFrom.file}, so the version of ${component.name} inside it cannot be read`);
  }
  const metadata = readJson(versionFile);
  const pointer = component.versionFrom.pointer.replace(/^\//, '').split('/');
  let version = metadata;
  for (const key of pointer) version = version?.[key];
  if (typeof version !== 'string' || version === '') {
    throw new Error(`${component.name}: ${carrier.name}/${component.versionFrom.file} has no ${component.versionFrom.pointer}`);
  }
  const evidence = (component.evidence ?? []).map((pattern) => {
    const prefix = dirname(pattern);
    const base = pattern.slice(prefix.length + 1);
    const folder = join(carrier.dir, prefix);
    const matcher = new RegExp(`^${base.replace(/[.]/g, '\\.').replace(/\*/g, '.*')}$`);
    const found = existsSync(folder) ? readdirSync(folder).filter((name) => matcher.test(name)) : [];
    return { pattern, found };
  });
  const missing = evidence.filter((entry) => entry.found.length === 0);
  if (missing.length > 0) {
    throw new Error(
      `${component.name}: ${carrier.name} is in the tree but does not carry ${missing.map((entry) => entry.pattern).join(', ')}, so the notice would ` +
        'describe a component that is not in the package',
    );
  }
  const vendored = options.texts.get(component.licence);
  const out = [];
  out.push(`${component.name} ${version}`);
  out.push(`    Ships inside: ${carrier.name} ${carrier.version}`);
  for (const entry of evidence) out.push(`    In the package: ${entry.found.map((name) => `${dirname(entry.pattern)}/${name}`).join(', ')}`);
  out.push(`    Version read from: ${carrier.name}/${component.versionFrom.file} "${component.versionFrom.pointer}" (the package's own metadata, not a file name)`);
  out.push(`    Licence declared by the package that carries it: ${component.licence}`);
  out.push(`    Modifications: ${component.modified ?? 'not stated here; this file does not read the binary'}`);
  if (!vendored) {
    out.push(`    Licence text: ${carrier.name} carries no licence file for ${component.name}, and no checked-in copy of ${component.licence} exists.`);
    return out.join('\n');
  }
  if (options.carrierQuoted && options.carrierQuoted.has(component.licence)) {
    out.push(`    Licence text: quoted under ${carrier.name} ${carrier.version} above (${vendored.spdx}, scripts/notices/${vendored.file}); it is not repeated here.`);
  } else {
    out.push(
      renderTextBlock(
        `Licence text: ${vendored.spdx} from scripts/notices/${vendored.file}`,
        vendored.path,
        vendored.text,
        `${carrier.name} carries no licence file for ${component.name}. Checked-in copy, source ${vendored.source} (retrieved ${vendored.retrieved}); sha256 ${vendored.digest}.`,
      ),
    );
  }
  out.push(`    Source for ${version}: ${component.source.url.replace('{version}', version)}`);
  if (component.buildSource) out.push(`    How the binaries were built: ${component.buildSource}`);
  if (component.source.note) out.push(`    ${component.source.note}`);
  return out.join('\n');
}

/**
 * The whole notices file, as text. Deterministic: the same tree produces the same bytes, which is what makes `--check` meaningful.
 */
/**
 * A package with neither a licence field nor a licence file has nothing to state, and the run stops on it. The payload tree and the clinic app's
 * bundle both read this one predicate, so the two halves cannot drift: the bundle half was missing it, and a bundled package that declares nothing and
 * carries no licence file was rendered as an entry quoting no licence at all - a silent gap in the file that ships, which is the defect this
 * generator exists to close. An exception in `scripts/notices/exceptions.json` states it instead, with the reason, as for the payload tree.
 */
function statesNothing(pkg, exceptions) {
  if (pkg.declared) return false;
  if (licenceFilesOf(pkg.dir).length > 0) return false;
  return !exceptions.has(pkg.name);
}

export function renderNotices(options) {
  const { root, payload, bundleFile, modulesRoot } = options;
  const modulesDir = modulesRoot ?? join(payload, 'server', 'node_modules');
  const { config, texts } = vendoredTexts(root);
  const packages = findPackages(modulesDir);
  const exceptionsByPackage = exceptions(root);

  // One entry per name@version: npm can put two copies of the same package in different folders, and they carry the same notice. The folders are
  // listed on the entry so the notice still says where each copy is.
  const unique = new Map();
  for (const pkg of packages) {
    const key = `${pkg.name}@${pkg.version}`;
    const existing = unique.get(key);
    if (existing) {
      existing.foundIn.push(pkg.dir);
      continue;
    }
    unique.set(key, { ...pkg, foundIn: [pkg.dir] });
  }
  const shipped = [...unique.values()].sort((a, b) => (a.name === b.name ? a.version.localeCompare(b.version) : a.name.localeCompare(b.name)));

  const problems = [];
  const withoutFiles = shipped.filter((pkg) => licenceFilesOf(pkg.dir).length === 0);
  for (const pkg of withoutFiles) {
    if (!statesNothing(pkg, exceptionsByPackage)) continue;
    problems.push(
      `${pkg.name}@${pkg.version} declares no licence and ships no licence file, so there is nothing to state. Add it to scripts/notices/exceptions.json ` +
        'with the reason, or make the package state its licence',
    );
  }

  // Every package's entry is rendered once, before the components that ship inside one of them: a component's licence text is quoted under its carrier
  // when the carrier already quotes it, and only quoted again when it does not.
  const entries = new Map();
  for (const pkg of shipped) {
    entries.set(`${pkg.name}@${pkg.version}`, renderPackageEntry({ ...pkg, foundIn: pkg.foundIn.join(', ') }, { texts, exceptions: exceptionsByPackage }));
  }

  const components = [];
  for (const component of config.components ?? []) {
    const carrier = shipped.find((pkg) => pkg.name === component.shipsIn);
    const carrierQuoted = carrier ? entries.get(`${carrier.name}@${carrier.version}`)?.quoted : undefined;
    const rendered = renderComponent(component, shipped, { texts, root, carrierQuoted });
    if (rendered) components.push(rendered);
  }

  let bundle = null;
  if (bundleFile) {
    bundle = bundledPackages(bundleFile, [modulesDir, join(root, 'node_modules')]);
    bundle.index = installedIndex(bundle.modulesRoots);
    for (const entry of bundle.listed) {
      const resolved = resolveInstalled(entry, bundle.index, root);
      if (resolved.dir === '') {
        problems.push(
          `${entry.name}@${entry.version} is in the app's bundle and no installed directory holds that name and version (${resolved.why}), so its ` +
            'licence text cannot be quoted',
        );
        continue;
      }
      // The same rule as the payload tree: a bundled package that states nothing stops the run rather than becoming an entry with no licence in it.
      const bundledManifest = readJson(join(resolved.dir, 'package.json'));
      if (statesNothing({ name: entry.name, dir: resolved.dir, declared: declaredLicence(bundledManifest) }, exceptionsByPackage)) {
        problems.push(
          `${entry.name}@${entry.version} is in the app's bundle, declares no licence and ships no licence file, so there is nothing to state. Add it to ` +
            'scripts/notices/exceptions.json with the reason, or make the package state its licence',
        );
      }
    }
  }

  const artworkFile = join(root, 'client', 'public', 'licenses', 'THIRD_PARTY_NOTICES.txt');
  const artwork = existsSync(artworkFile) ? readText(artworkFile) : null;

  const lines = [];
  lines.push('THIRD-PARTY NOTICES');
  lines.push('===================');
  lines.push('');
  lines.push('This file lists the third-party code that ships in this installation, the licence each package declares,');
  lines.push('and the licence text each package carries. It was generated from the tree that ships, not from a lockfile:');
  lines.push('from the packages installed in the program\'s own node_modules and from the package list the clinic app\'s');
  lines.push('build recorded for its bundle. It records what ships and what each package says about its licence; it is not');
  lines.push('legal advice, and it draws no conclusion about whether these notices are sufficient.');
  lines.push('');
  lines.push('Generated by scripts/third-party-notices.mjs. Do not edit this file by hand: regenerate it.');
  lines.push('');
  lines.push(`Packages listed: ${shipped.length} (from ${modulesDir})`);
  if (bundle) lines.push(`Packages in the clinic app's bundle: ${bundle.listed.length} (from ${bundleFile})`);
  lines.push(`Packages that ship no licence file: ${withoutFiles.length}`);
  if (withoutFiles.length > 0) {
    lines.push('    Named here, because a package that ships no licence file is a fact a reader has to be told:');
    for (const pkg of withoutFiles) lines.push(`      ${pkg.name} ${pkg.version} (declares ${pkg.declared ?? 'no licence field'})`);
  }
  lines.push('');
  lines.push('The licence text under each package is that package\'s own licence file, quoted verbatim. Line endings are');
  lines.push('folded to LF and trailing blank lines are trimmed; nothing else is changed. Where an entry quotes a checked-in');
  lines.push('copy instead, the entry says so,');
  lines.push('names the file and the digest, and gives where the copy came from.');
  lines.push('');

  lines.push('================================================================================');
  lines.push('1. Packages installed in the program (payload\\server\\node_modules)');
  lines.push('================================================================================');
  lines.push('');
  const programStart = lines.length;
  for (const pkg of shipped) {
    lines.push(entries.get(`${pkg.name}@${pkg.version}`).text);
    lines.push('');
  }
  const programSection = lines.slice(programStart).join('\n');

  if (components.length > 0) {
    lines.push('================================================================================');
    lines.push('2. Third-party components that ship inside a package');
    lines.push('================================================================================');
    lines.push('');
    for (const component of components) {
      lines.push(component);
      lines.push('');
    }
  }

  let bundleSection = '';
  if (bundle) {
    const bundleStart = lines.length;
    lines.push('================================================================================');
    lines.push('3. Packages compiled into the clinic app\'s bundle');
    lines.push('================================================================================');
    lines.push('');
    lines.push('The app has no node_modules of its own: these packages are compiled into the files under client\\dist.');
    lines.push('Each entry quotes the licence text of the directory the bundler recorded as the source of the code it kept,');
    lines.push('not whichever copy of that name happens to sit at the top of the tree: two versions of one package can be');
    lines.push('installed at once, and the top-level one is not necessarily the one in the bundle. Where that directory was');
    lines.push('gone, the entry says so and quotes an exact name@version match found by searching instead.');
    lines.push('');
    for (const entry of [...bundle.listed].sort((a, b) => a.name.localeCompare(b.name))) {
      const resolved = resolveInstalled(entry, bundle.index, root);
      if (resolved.dir === '') continue;
      const installed = resolved;
      const manifest = readJson(join(installed.dir, 'package.json'));
      lines.push(
        renderPackageEntry(
          {
            dir: installed.dir,
            name: entry.name,
            version: entry.version,
            declared: declaredLicence(manifest),
            repository: repositoryOf(manifest),
            homepage: typeof manifest.homepage === 'string' ? manifest.homepage : '',
            foundIn: `${installed.dir} (${installed.from})`,
          },
          { texts },
        ).text,
      );
      lines.push('');
    }
    if (bundle.firstParty.length > 0) {
      lines.push(`First-party packages in the bundle, listed so the inventory is complete: ${bundle.firstParty.join(', ')}`);
      lines.push('');
    }
    bundleSection = lines.slice(bundleStart).join('\n');
  }

  if (artwork) {
    lines.push('================================================================================');
    lines.push('4. Third-party content that is not a package: the dental chart artwork');
    lines.push('================================================================================');
    lines.push('');
    lines.push('The clinic app\'s dental chart carries artwork derived from two MIT-licensed projects. Their notices are kept');
    lines.push('in client/public/licenses/THIRD_PARTY_NOTICES.txt and are reproduced here, verbatim, so that one file carries');
    lines.push('everything a clinic is given.');
    lines.push('');
    lines.push(artwork.replace(/\n$/, ''));
    lines.push('');
  }

  lines.push('================================================================================');
  lines.push('5. What this file does not cover');
  lines.push('================================================================================');
  lines.push('');
  lines.push('The installation also carries components that are not npm packages, and this generator does not read them:');
  lines.push('the Node runtime (payload\\node\\node.exe), the portable shell (payload\\git), Caddy, age, age-keygen, rclone,');
  lines.push('WinSW, the PostgreSQL binaries archive, and the Electron shell the installer itself is built from. Their');
  lines.push('licence texts come from their own archives, not from this tree, and the inventory of what each one owes is');
  lines.push('specs/079-hybrid-local-first/work-packages/wp-03/manifest.md §6 - including the two notice questions still');
  lines.push('open there (the MSYS2 shell\'s licence set and Electron\'s Chromium notices, issue #496). A reader looking for a');
  lines.push('complete set for the artifact needs those as well as this file.');
  lines.push('');

  const text = `${lines.join('\n').replace(/\n+$/, '')}\n`;

  // The gate: a package that is in the tree and cannot be stated is a failure, not a paragraph. `--check` compares the file on disk with what this
  // tree produces, so a package added to the payload after the notices were written fails the run that finds it.
  const occurrences = (candidate, heading) => candidate.split('\n').filter((line) => line.trim() === heading).length;
  const verify = (sections) => {
    for (const pkg of shipped) {
      const heading = `${pkg.name} ${pkg.version}`.trim();
      const seen = occurrences(sections.program, heading);
      if (seen !== 1) problems.push(`${heading} appears ${seen} time(s) under "1. Packages installed in the program"; every package in the tree must appear there exactly once`);
    }
    if (bundle) {
      for (const entry of bundle.listed) {
        const heading = `${entry.name} ${entry.version}`.trim();
        const seen = occurrences(sections.bundle ?? '', heading);
        if (seen !== 1) problems.push(`${entry.name}@${entry.version} is in the app's bundle and appears ${seen} time(s) under "3."; it must appear there exactly once`);
      }
    }
  };
  verify({ program: programSection, bundle: bundleSection });

  return { text, problems, counts: { packages: shipped.length, bundled: bundle ? bundle.listed.length : 0, withoutFiles: withoutFiles.length } };
}

export function parseArguments(argv) {
  const options = { payload: '', modulesRoot: '', out: '', root: DEFAULT_ROOT, bundle: '', check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`${arg} needs a value`);
      return argv[i];
    };
    if (arg === '--payload') options.payload = resolve(next());
    else if (arg === '--modules') options.modulesRoot = resolve(next());
    else if (arg === '--out') options.out = resolve(next());
    else if (arg === '--root') options.root = resolve(next());
    else if (arg === '--bundle') options.bundle = resolve(next());
    else if (arg === '--check') options.check = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`unknown argument ${arg}`);
  }
  return options;
}

const USAGE = `usage: node scripts/third-party-notices.mjs --payload <payload dir> --out <file> [--bundle <bundle-packages.json>] [--root <repo>] [--check]
       node scripts/third-party-notices.mjs --modules <node_modules dir> --out <file> [--check]`;

function main(argv) {
  const options = parseArguments(argv);
  if (options.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (!options.out) throw new Error('--out is required');
  if (!options.payload && !options.modulesRoot) throw new Error('--payload or --modules is required');
  const result = renderNotices({
    root: options.root,
    payload: options.payload,
    modulesRoot: options.modulesRoot || undefined,
    bundleFile: options.bundle || undefined,
  });
  if (result.problems.length > 0) {
    process.stderr.write(`third-party-notices: the tree cannot be stated as it is:\n${result.problems.map((line) => `  - ${line}`).join('\n')}\n`);
    return 1;
  }
  if (options.check) {
    if (!existsSync(options.out)) {
      process.stderr.write(`third-party-notices: ${options.out} is not there, so there is nothing to compare the tree with\n`);
      return 1;
    }
    const existing = readFileSync(options.out, 'utf8');
    if (existing !== result.text) {
      const before = new Set(existing.split('\n').filter((line) => line && !line.startsWith(' ')));
      const after = new Set(result.text.split('\n').filter((line) => line && !line.startsWith(' ')));
      const added = [...after].filter((line) => !before.has(line)).slice(0, 20);
      const removed = [...before].filter((line) => !after.has(line)).slice(0, 20);
      process.stderr.write(
        `third-party-notices: ${options.out} is not what this tree produces - it has fallen out of step with the shipped tree\n` +
          (added.length ? `  only in the tree: ${added.join(' | ')}\n` : '') +
          (removed.length ? `  only in the file: ${removed.join(' | ')}\n` : ''),
      );
      return 1;
    }
    process.stdout.write(`third-party-notices: ${options.out} matches the shipped tree (${result.counts.packages} packages)\n`);
    return 0;
  }
  mkdirSync(dirname(options.out), { recursive: true });
  writeFileSync(options.out, result.text, 'utf8');
  process.stdout.write(
    `third-party-notices: ${options.out} - ${result.counts.packages} packages` +
      (result.counts.bundled ? `, ${result.counts.bundled} in the app's bundle` : '') +
      (result.counts.withoutFiles ? `, ${result.counts.withoutFiles} shipping no licence file (named in the file)` : '') +
      '\n',
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`third-party-notices: ${error.message}\n`);
    process.exitCode = 1;
  }
}
