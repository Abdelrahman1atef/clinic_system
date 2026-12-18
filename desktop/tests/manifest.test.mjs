import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * T021 (079 WP-27): the two files the build reads before it compiles anything, checked here rather than in CI.
 *
 * The first `desktop-check` run failed in eight seconds with `error: duplicate key --> Cargo.toml:17`, because a dependency line was added twice -
 * a mistake a person reads past and a parser does not. It also catches the other shape that fails a Windows build late: a `tauri.conf.json` that
 * names an asset which is not in the tree.
 */
const root = path.resolve(import.meta.dirname, '..');
const cargo = fs.readFileSync(path.join(root, 'src-tauri/Cargo.toml'), 'utf8');
const config = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));

/** Keys per `[section]`, so a duplicate inside one table is caught the way cargo catches it. */
const keysBySection = (toml) => {
  const out = new Map();
  let section = '(top)';
  for (const line of toml.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const header = trimmed.match(/^\[([^\]]+)\]$/);
    if (header) {
      section = header[1];
      continue;
    }
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    out.set(section, [...(out.get(section) ?? []), key]);
  }
  return out;
};

test('Cargo.toml declares no key twice in the same table', () => {
  const duplicates = [...keysBySection(cargo)]
    .flatMap(([section, keys]) => keys.filter((key, i) => keys.indexOf(key) !== i).map((key) => `${section}.${key}`));
  assert.deepEqual(duplicates, []);
});

test('the shell depends on tauri and the opener exactly once each', () => {
  const deps = keysBySection(cargo).get('dependencies') ?? [];
  assert.equal(deps.filter((k) => k === 'tauri').length, 1);
  assert.equal(deps.filter((k) => k === 'tauri-plugin-opener').length, 1);
  assert.ok((keysBySection(cargo).get('build-dependencies') ?? []).includes('tauri-build'));
});

test('the default icon the Tauri context needs is in the tree', () => {
  // `tauri::generate_context!` opens `icons/icon.png` whether or not `bundle.icon` names it; its absence is what failed the second CI run.
  assert.ok(fs.existsSync(path.join(root, 'src-tauri/icons/icon.png')), 'icons/icon.png is required by generate_context!');
});

test('every asset tauri.conf.json names exists on disk', () => {
  const named = config.bundle?.icon ?? [];
  for (const icon of named) assert.ok(fs.existsSync(path.join(root, 'src-tauri', icon)), `${icon} is named but missing`);
  // The window is created in code, so the config must not also declare one.
  assert.deepEqual(config.app?.windows ?? [], []);
});
