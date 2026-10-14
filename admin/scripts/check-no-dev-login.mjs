#!/usr/bin/env node
// 027 T104: fails when a production build of the console contains the development quick sign-in. Run after
// `vite build` (see `build:check`): it scans every emitted file for the route and the component's markers.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, '..', 'dist');
const MARKERS = ['platform-quick-login', 'DevSignIn'];

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

export const findDevLogin = (root) =>
  walk(root)
    .filter((f) => /\.(js|css|html|json|map)$/.test(f))
    .flatMap((f) => {
      const text = fs.readFileSync(f, 'utf8');
      return MARKERS.filter((m) => text.includes(m)).map((m) => `${path.relative(root, f)}: ${m}`);
    });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!fs.existsSync(dist)) {
    console.error('check-no-dev-login: no dist/ — run `vite build` first');
    process.exit(1);
  }
  const hits = findDevLogin(dist);
  if (hits.length > 0) {
    console.error('check-no-dev-login: the production build contains the dev sign-in:\n  ' + hits.join('\n  '));
    process.exit(1);
  }
  console.log('check-no-dev-login: ok — no dev sign-in in the production build');
}
