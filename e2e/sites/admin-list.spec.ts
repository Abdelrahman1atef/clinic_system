// #512: the question a retry asks before it creates a row, against a page that is slow in the way the real one is. It is here because it needs a browser
// and no stack: the whole page is served from this file. The critical path itself reaches this branch only on a retry, and only on a slow runner.
import { test, expect } from '@playwright/test';
import { openAdminList } from '../helpers/admin-list';

/** `/admin/users` as the browser sees it: nothing while the page's code loads, a skeleton row while the list loads, then the rows. */
const slowPage = `<body><script>
  setTimeout(() => {
    document.body.innerHTML = '<table><tbody><tr><td><div class="animate-pulse">.</div></td></tr></tbody></table>';
    fetch('/api/v1/users').then(() => setTimeout(() => {
      document.querySelector('tbody').innerHTML = '<tr><td>doctor@e2e.clinic.test</td></tr>';
    }, 200));
  }, 400);
</script></body>`;

test('a row the failed attempt created is seen, however late the page draws its list', async ({ page }) => {
  await page.route('http://clinic.test/**', (route) =>
    route.request().url().includes('/api/') ? route.fulfill({ json: {} }) : route.fulfill({ contentType: 'text/html', body: slowPage }));
  await openAdminList(page, 'http://clinic.test/admin/users', '/api/v1/users');
  // `count()` and not `toHaveCount`: the critical path decides on what is there at this moment, and a waiting assertion would hide the defect.
  expect(await page.getByRole('row').filter({ hasText: 'doctor@e2e.clinic.test' }).count()).toBe(1);
});
