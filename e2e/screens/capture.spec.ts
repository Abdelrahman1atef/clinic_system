// 033 (MVP v1.28 G31; T015): captures the tour's seven screens from the fictional demo clinic — Arabic and English, light,
// desktop (1440×900) and phone (390×844), both at 2× — into e2e/screens/out/<step>.<lang>.<device>.png (gitignored),
// for landing/scripts/encode-screens.mjs. The stack (stack.ts) builds the demo clinic with its showcase story; the Owner
// signs in with DEMO_PASSWORD (never printed).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../helpers/sign-in';

const here = path.dirname(fileURLToPath(import.meta.url));

interface Showcase {
  owner_email: string;
  patient_id: string;
  open_encounter_id: string;
  perio_exam_id: string;
  plan_id: string;
  invoice_id: string;
}

const out = path.join(here, 'out');
const password = process.env.DEMO_PASSWORD ?? '';

const ROUTES: Record<string, (s: Showcase) => string> = {
  today: () => '/today',
  hub: (s) => `/patients/${s.patient_id}`,
  visit: (s) => `/encounters/${s.open_encounter_id}`,
  chart: (s) => `/patients/${s.patient_id}?tab=chart`,
  perio: (s) => `/patients/${s.patient_id}/perio/${s.perio_exam_id}`,
  plan: (s) => `/treatment-plans/${s.plan_id}`,
  invoice: (s) => `/billing/invoices/${s.invoice_id}`,
};

const DEVICES = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } } as const;

/** Toasts, carets and the connection banner never belong in a product picture. */
const QUIET_CSS = '[role="status"][aria-live] > *, [data-testid="connection-banner"] { display: none !important; } * { caret-color: transparent !important; }';

const quiet = async (page: Page) => {
  await page.addInitScript((css) => {
    const add = () => {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.appendChild(style);
    };
    if (document.head) add();
    else document.addEventListener('DOMContentLoaded', add);
  }, QUIET_CSS);
  await page.clock.setFixedTime(new Date());
};

for (const lang of ['ar', 'en'] as const) {
  for (const [device, viewport] of Object.entries(DEVICES)) {
    test(`tour screens ${lang} ${device}`, async ({ browser }) => {
      test.skip(!password, 'DEMO_PASSWORD is not set');
      const showcase = JSON.parse(fs.readFileSync(path.join(out, 'showcase.json'), 'utf8')) as Showcase;
      const context = await browser.newContext({ viewport, deviceScaleFactor: 2, locale: lang === 'ar' ? 'ar-SA' : 'en-GB', colorScheme: 'light', reducedMotion: 'reduce' });
      const page = await context.newPage();
      await quiet(page);
      await signIn(page, showcase.owner_email, password, lang);
      for (const [step, route] of Object.entries(ROUTES)) {
        await page.goto(route(showcase));
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
        await page.waitForLoadState('networkidle');
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(out, `${step}.${lang}.${device}.png`), fullPage: false, animations: 'disabled' });
      }
      await context.close();
    });
  }
}
