// 026 (US6, R24, FR-036/FR-037): the one `test` every spec imports — attaches the console guard to every page
// automatically (so a spec fails on a CSP violation or an uncaught error even without asserting on it) and
// exposes the Owner credentials `global-setup.ts` created.
import { test as base } from '@playwright/test';
import fs from 'node:fs';
import { bootstrapInfoPath, type BootstrapInfo } from '../env';
import { installConsoleGuard } from './console-guard';

export const test = base.extend<{ bootstrapInfo: BootstrapInfo }>({
  bootstrapInfo: async ({}, use) => {
    const info = JSON.parse(fs.readFileSync(bootstrapInfoPath, 'utf8')) as BootstrapInfo;
    await use(info);
  },

  page: async ({ page }, use) => {
    const guard = installConsoleGuard(page);
    await use(page);
    guard.assertNoViolations();
  },
});

export { expect } from '@playwright/test';
