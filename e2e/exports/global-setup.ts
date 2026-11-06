import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { outDirName } from './groups';

/** Builds every PDF of the matrix (a child process: react-pdf and its bundle stay out of the test runner) and refuses to go on if any of them failed to build. */
export default async function globalSetup() {
  const here = import.meta.dirname;
  execFileSync(process.execPath, [path.join(here, 'build', 'run-build.mjs')], { cwd: path.resolve(here, '..'), stdio: 'inherit' });
  const manifest: { id: string; lang: string; error?: string }[] = JSON.parse(readFileSync(path.join(here, outDirName(), 'manifest.json'), 'utf8'));
  const failed = manifest.filter((m) => m.error);
  if (failed.length > 0) throw new Error(`${failed.length} PDF(s) did not build:\n${failed.map((f) => `${f.id} [${f.lang}]: ${f.error?.split('\n')[0]}`).join('\n')}`);
}
