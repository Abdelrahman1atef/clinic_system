// Copies the shared Cairo font files into an app's public folder (`/fonts/cairo/*` is what fonts.css points at).
// Usage: node ../packages/ui/scripts/copy-ui-assets.mjs <app-public-dir>   (idempotent; the copy is git-ignored)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(here, '../fonts/cairo');
const target = process.argv[2];

if (!target) {
  console.error('copy-ui-assets: pass the app public directory, e.g. public');
  process.exit(1);
}

const destination = path.resolve(process.cwd(), target, 'fonts', 'cairo');
fs.mkdirSync(destination, { recursive: true });

let copied = 0;
for (const name of fs.readdirSync(source)) {
  const from = path.join(source, name);
  const to = path.join(destination, name);
  const wanted = fs.readFileSync(from);
  if (!fs.existsSync(to) || !fs.readFileSync(to).equals(wanted)) {
    fs.writeFileSync(to, wanted);
    copied += 1;
  }
}
console.log(`copy-ui-assets: ${copied} file(s) copied to ${path.relative(process.cwd(), destination)}`);
