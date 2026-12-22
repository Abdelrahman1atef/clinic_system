// 079 (#389): the journey with its animation on, against the built site, in a real browser.
//
// Two things made this worth writing rather than assuming. `landing/test/setup.ts` removes `Element.prototype.animate`, so every
// jsdom test starts each scene at its end state - the animation itself runs in no test at all. And `WorkspaceScene` only shows its
// last line once its sequence has finished: `play(art)` twice, then `stagger(cards)`, then `setDone(true)`. A scene that never
// resolves, or a viewBox zoom that lands on the wrong frame, is invisible to the suite and obvious to a visitor.
//
// So the assertion is not "the text exists" - it is "the text is absent when the scene opens and present within a bounded time",
// which is exactly the difference between an animation that finishes and one that does not.
//
// The site's default language is Arabic: `/` is the Arabic page and `/en/` is the other one. The spec walks `/`, because that is
// what a visitor gets, and reads its strings from `ar.ts` rather than hard-coding them.
import { test, expect } from '@playwright/test';
import { ar } from '../../landing/src/i18n/ar';

/** The scene's own sequence is under three seconds; twenty is a scene that never finished. */
const SCENE_BUDGET_MS = 20_000;

test('the journey, with the animation on, reaches its last scene in a bounded time', async ({ page }) => {
  await page.goto('/');

  // The branch under test, stated rather than assumed: the page must not be in reduced motion, and the API it animates with must
  // be there. A runner or a config that flipped either would otherwise pass this file while testing nothing.
  expect(await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: no-preference)').matches), 'the journey must run with animation on').toBe(true);
  expect(await page.evaluate(() => typeof (Element.prototype as Element & { animate?: unknown }).animate), 'the Web Animations API must be there').toBe('function');

  await page.getByRole('button', { name: ar.journey.skip_intro }).click();
  await page.getByRole('button', { name: ar.journey.browse_all }).click();

  // Dentistry is the specialty the site has a workspace scene for; the list is the way in a visitor actually takes.
  await page.getByRole('button', { name: ar.journey.browse_all }).waitFor({ state: 'detached' }).catch(() => undefined);
  await page.getByRole('button', { name: /طب الأسنان/ }).first().click();

  const lastLine = page.getByText(ar.scene.ready, { exact: true });
  // One read, not a retrying assertion: at this instant the sequence has not finished, so the line is not there yet.
  expect(await lastLine.count(), 'the last line is not on screen the moment the scene opens - that is what the animation is').toBe(0);

  await expect(lastLine).toBeVisible({ timeout: SCENE_BUDGET_MS });

  // And the scene that finished is usable: the tour it offers is a real button, not a still frame.
  await expect(page.getByRole('button', { name: ar.scene.explore_workflow })).toBeVisible();
});
