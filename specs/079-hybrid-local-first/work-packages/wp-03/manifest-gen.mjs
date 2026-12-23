#!/usr/bin/env node
/**
 * WP-03 T061-03 / T128: print the component inventory tables from the repository's own pins.
 *
 * Why this exists: the specification's exit test for T061-03 is that the inventory "is generated from the
 * lockfiles and the image, not retyped". A table typed by hand from a file that changes under it is the
 * defect this script removes. It reads only files in this repository, writes nothing, and prints markdown
 * tables on stdout - the tables in `manifest.md` are this script's output, pasted.
 *
 * Run from the repository root:
 *
 *     node specs/079-hybrid-local-first/work-packages/wp-03/manifest-gen.mjs
 *
 * Every value it prints is a value it read. If a pin moves in one of the scripts, this output changes and
 * the document no longer matches it - which is the point.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

function pin(rel, name, pattern) {
  const match = read(rel).match(pattern);
  if (!match) throw new Error(`manifest-gen: ${name} not found in ${rel} (pattern ${pattern})`);
  return match[1];
}

const NATIVE = 'deploy/windows/native/native-stack.ps1';
const PAYLOAD = 'deploy/windows/setup/build-payload.ps1';
const RUNTIME = 'deploy/windows/setup/runtime-pin.ps1';
const DIGEST = 'deploy/windows/setup/archive-digest.ps1';

const pgUrl = pin(DIGEST, 'the PostgreSQL archive URL', /Get-PostgresZipUrl \{ return '([^']+)'/);
const pgSha = pin(DIGEST, 'the PostgreSQL archive digest', /Get-PostgresZipPin \{ return '([0-9a-f]{64})'/);
const caddyVersion = pin(NATIVE, 'the Caddy version', /\[string\]\$CaddyVersion = '([^']+)'/);
const caddyZipSha = pin(NATIVE, 'the Caddy archive digest', /\[string\]\$CaddyZipSha256 = '([0-9a-f]{64})'/);
const caddyExeSha = pin(NATIVE, 'the Caddy executable digest', /Name = 'caddy'.*?FileSha256 = '([0-9a-f]{64})'/);
const ageVersion = pin(NATIVE, 'the age version', /\[string\]\$AgeVersion = '([^']+)'/);
const ageZipSha = pin(NATIVE, 'the age archive digest', /Name = 'age'.*?ArchiveSha256 = '([0-9a-f]{64})'/);
const ageExeSha = pin(NATIVE, 'the age executable digest', /Name = 'age'.*?FileSha256 = '([0-9a-f]{64})'/);
const ageKeygenSha = pin(NATIVE, 'the age-keygen digest', /'age-keygen\.exe' = '([0-9a-f]{64})'/);
const rcloneVersion = pin(NATIVE, 'the rclone version', /\[string\]\$RcloneVersion = '([^']+)'/);
const rcloneZipSha = pin(NATIVE, 'the rclone archive digest', /Name = 'rclone'.*?ArchiveSha256 = '([0-9a-f]{64})'/);
const rcloneExeSha = pin(NATIVE, 'the rclone executable digest', /Name = 'rclone'.*?FileSha256 = '([0-9a-f]{64})'/);
const winswVersion = pin(NATIVE, 'the WinSW version', /\[string\]\$WinSwVersion = '([^']+)'/);
const winswSha = pin(NATIVE, 'the WinSW digest', /Name = 'WinSW'.*?FileSha256 = '([0-9a-f]{64})'/);
const gitVersion = pin(PAYLOAD, 'the portable Git version', /\[string\]\$PortableGitVersion = '([^']+)'/);
const gitSha = pin(PAYLOAD, 'the portable Git archive digest', /\[string\]\$PortableGitSha256 = '([0-9a-f]{64})'/);
// 079 (#497): the runtime was the one component with no pin, and this row said so. It is pinned now, by digest and by version, in `runtime-pin.ps1` -
// so the row is read from there like every other pin, and `.nvmrc` is checked against it rather than printed as if it were the pin. If the two disagree
// the build's `actions/setup-node` puts a different executable on the PATH than the payload ships, and a document that said "the same version" would be
// describing a repository that does not exist.
const nodeVersion = pin(RUNTIME, 'the Node runtime version', /function Get-NodeExeVersion \{ return '([^']+)' \}/);
const nodeSha = pin(RUNTIME, 'the Node runtime digest', /function Get-NodeExePin \{ return '([0-9a-f]{64})' \}/);
const nvmrc = read('.nvmrc').trim().replace(/^v/, '');
if (nvmrc !== nodeVersion.replace(/^v/, '')) {
  throw new Error(`manifest-gen: .nvmrc names ${nvmrc} and ${RUNTIME} pins ${nodeVersion}. The runtime setup-node puts on the PATH is not the runtime the payload ships.`);
}
const electron = JSON.parse(read('desktop/package.json')).devDependencies.electron;

console.log('### The pins the payload is built from\n');
console.log('| Component | Version | Digest (SHA-256, as recorded in the repository) | The pin lives in |');
console.log('|---|---|---|---|');
console.log(`| PostgreSQL binaries | ${pgUrl.split('/').pop()} | \`${pgSha}\` | \`${DIGEST}\` |`);
console.log(`| Node.js runtime | ${nodeVersion} (\`.nvmrc\` names the same version) | \`${nodeSha}\` | \`${RUNTIME}\` |`);
console.log(`| Portable Git (MSYS2 shell) | ${gitVersion} | archive \`${gitSha}\` | \`${PAYLOAD}\` |`);
console.log(`| Caddy | ${caddyVersion} | archive \`${caddyZipSha}\`, \`caddy.exe\` \`${caddyExeSha}\` | \`${NATIVE}\` |`);
console.log(`| age | ${ageVersion} | archive \`${ageZipSha}\`, \`age.exe\` \`${ageExeSha}\`, \`age-keygen.exe\` \`${ageKeygenSha}\` | \`${NATIVE}\` |`);
console.log(`| rclone | ${rcloneVersion} | archive \`${rcloneZipSha}\`, \`rclone.exe\` \`${rcloneExeSha}\` | \`${NATIVE}\` |`);
console.log(`| WinSW | ${winswVersion} | \`WinSW-x64.exe\` \`${winswSha}\` | \`${NATIVE}\` |`);
console.log(`| Electron (the shell) | ${electron} | none in the repository - resolved from the range at install time | \`desktop/package.json\` |`);
console.log('');

function tree(rel, label, ships) {
  const data = JSON.parse(read(rel));
  const entries = Object.entries(data.packages ?? {}).filter(([name]) => name);
  const production = entries.filter(([, entry]) => !entry.dev);
  const licences = new Map();
  const unlabelled = [];
  for (const [name, entry] of production) {
    let licence = entry.license;
    if (licence && typeof licence === 'object') licence = licence.type;
    if (!licence) unlabelled.push(name);
    const key = licence || '(no licence field)';
    licences.set(key, (licences.get(key) ?? 0) + 1);
  }
  console.log(`### ${label}\n`);
  console.log(`\`${rel}\`, lockfileVersion ${data.lockfileVersion}: ${entries.length} entries, ${production.length} of them not marked \`dev: true\` (${ships ? 'the tree that ships' : 'does not ship as such'}).\n`);
  console.log('| Licence | Entries |');
  console.log('|---|---:|');
  for (const [licence, count] of [...licences].sort((a, b) => b[1] - a[1])) console.log(`| ${licence} | ${count} |`);
  console.log('');
  if (unlabelled.length) {
    console.log('Entries with no licence field: ' + unlabelled.map((n) => `\`${n.replace('node_modules/', '')}\``).join(', ') + '.\n');
  }
}

tree('server/package-lock.json', "The server's dependency tree", true);
tree('package-lock.json', 'The monorepo tree', false);

const fontDir = join(root, 'packages/ui/fonts/cairo');
const { readdirSync, existsSync } = await import('node:fs');
const fonts = existsSync(fontDir) ? readdirSync(fontDir) : [];
const notices = existsSync(join(root, 'client/public/licenses/THIRD_PARTY_NOTICES.txt'));
console.log('### Files the packaging step has to carry\n');
console.log('| File | Present in the repository |');
console.log('|---|---|');
console.log(`| \`packages/ui/fonts/cairo/OFL.txt\` (SIL OFL 1.1 for the Cairo font) | ${fonts.includes('OFL.txt') ? 'yes' : 'NO'} |`);
console.log(`| \`client/public/licenses/THIRD_PARTY_NOTICES.txt\` | ${notices ? 'yes' : 'NO'} |`);
console.log(`| Cairo font files | ${fonts.filter((f) => f.endsWith('.ttf') || f.endsWith('.woff2')).join(', ') || 'none'} |`);
