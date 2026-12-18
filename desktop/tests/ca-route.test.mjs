import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * T029-01 (079 WP-06), step 2: the two halves of the certificate page that live in different files.
 *
 * The shell reads the local authority's root from a path on the clinic's own server, and Caddy serves it from a route in `deploy/Caddyfile`.
 * Nothing in either language checks the other, so a change to one is a page that silently stops working on a machine that has no other way to
 * tell - the address is compiled in and the clinic cannot fix it. This file is that check, and it runs in the same job as the address rules.
 */
const root = path.resolve(import.meta.dirname, '..');
const repo = path.resolve(root, '..');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/ca.rs'), 'utf8');
const caddyfile = fs.readFileSync(path.join(repo, 'deploy/Caddyfile'), 'utf8');
const page = fs.readFileSync(path.join(root, 'ui/index.html'), 'utf8');
const config = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));

test('the shell asks for the path the edge serves the local root on', () => {
  const declared = rust.match(/pub const ROOT_PATH: &str = "([^"]+)"/)?.[1];
  assert.equal(declared, '/local-ca.crt');
  assert.ok(caddyfile.includes(`@localCaRoot path ${declared}\n`), 'deploy/Caddyfile does not serve the path the shell requests');
  // And it serves the authority Caddy creates, not some other file that happens to sit at that path.
  const block = caddyfile.match(/@localCaRoot path [^\n]+\nhandle @localCaRoot \{\n([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(block, /root \* \/data\/caddy\/pki\/authorities\/local/);
  assert.match(block, /rewrite \* \/root\.crt/);
  assert.match(block, /file_server/);
});

test('the page can reach the app at all, which is a config key and not a code path', () => {
  // Without `withGlobalTauri` the page's `window.__TAURI__` is undefined and the page renders nothing: a failure with no error in it.
  assert.equal(config.app?.withGlobalTauri, true);
  assert.match(page, /window\.__TAURI__\?\.core\?\.invoke/);
});

test('the only way to an install is the button', () => {
  const installs = [...page.matchAll(/call\('ca_install'\)/g)];
  assert.equal(installs.length, 1, 'the install command must appear once, so there is one place to read');
  // Preceded by the onclick that fires it - not by the load path, which is what a silent install would look like.
  const before = page.slice(0, installs[0].index);
  assert.match(before.slice(-40), /onclick="$/);
  // The page loads by asking what the state is, never by changing it.
  assert.match(page, /\n\s+call\('ca_report'\);\n\s+<\/script>/);
});
