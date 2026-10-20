#!/usr/bin/env node
// 033 (MVP v1.28 G31; LANDING §5 S7): turns the captured PNGs (e2e/screens/out/<step>.<lang>.<device>.png) into the
// site's AVIF + WebP files at two widths per device, writes the manifest the tour reads (src/data/screens.json) and
// refuses files over the budget. Screenshots come only from the fictional demo clinic (docs/operations/public-site.md).
//
//   npm run screens:encode -w landing            (after `npx playwright test -c screens/capture.config.ts` in e2e/)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import sharp from 'sharp';

const here = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(here), '..');
const input = path.resolve(root, '../e2e/screens/out');
const output = path.join(root, 'public/screens');
const manifestPath = path.join(root, 'src/data/screens.json');

export const STEPS = ['today', 'hub', 'visit', 'chart', 'perio', 'plan', 'invoice'];
export const LANGS = ['ar', 'en'];
export const WIDTHS = { desktop: [640, 1280], phone: [390, 780] };
export const BUDGET = { avifDesktopKb: 60, folderMb: 6 };

const kb = (bytes) => Math.round(bytes / 1024);

const gitSha = () => {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim();
  } catch {
    return 'unknown';
  }
};

export const encodeAll = async () => {
  if (!fs.existsSync(input)) throw new Error(`No captures in ${input} — run the capture first.`);
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output, { recursive: true });
  const manifest = { generated_at: new Date().toISOString(), git_sha: gitSha(), steps: {} };
  let total = 0;
  const over = [];
  for (const step of STEPS) {
    for (const lang of LANGS) {
      for (const device of Object.keys(WIDTHS)) {
        const source = path.join(input, `${step}.${lang}.${device}.png`);
        if (!fs.existsSync(source)) continue;
        const meta = await sharp(source).metadata();
        const entry = { width: meta.width, height: meta.height, files: [] };
        for (const width of WIDTHS[device]) {
          const height = Math.round((meta.height * width) / meta.width);
          for (const format of ['avif', 'webp']) {
            const name = `${step}.${lang}.${device}.${width}.${format}`;
            const file = path.join(output, name);
            const pipeline = sharp(source).resize({ width });
            await (format === 'avif' ? pipeline.avif({ quality: 50, effort: 6 }) : pipeline.webp({ quality: 72 })).toFile(file);
            const size = fs.statSync(file).size;
            total += size;
            if (format === 'avif' && device === 'desktop' && width === WIDTHS.desktop[1] && kb(size) > BUDGET.avifDesktopKb) over.push(`${name} ${kb(size)} KB`);
            entry.files.push({ src: `/screens/${name}`, width, height, format });
          }
        }
        ((manifest.steps[step] ??= {})[lang] ??= {})[device] = entry;
      }
    }
  }
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  if (total / 1024 / 1024 > BUDGET.folderMb) over.push(`folder ${(total / 1024 / 1024).toFixed(1)} MB`);
  return { total, over };
};

if (process.argv[1] && path.resolve(process.argv[1]) === here) {
  encodeAll()
    .then(({ total, over }) => {
      console.log(`screens: ${(total / 1024 / 1024).toFixed(2)} MB written`);
      if (over.length) {
        console.error(`over budget:\n  ${over.join('\n  ')}`);
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    });
}
