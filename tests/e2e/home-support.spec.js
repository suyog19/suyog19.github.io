const { test, expect } = require('@playwright/test');
const event = require('../../data/training-events.json');

const learningPages = [
  '/privacy/', '/training/', '/training/provider/', '/training/register-interest/',
  '/training/applied-data-analysis-with-python/',
  '/training/engineering-reliable-ai-systems/',
  '/training/generative-ai-application-development/',
  '/training/practical-machine-learning-foundations/',
  '/training/python-foundations-for-data-science/',
  '/training/events/' + event.slug + '/',
  '/training/policies/', '/training/policies/cancellation-refunds/',
  '/training/policies/conduct-recording/', '/training/policies/terms/',
];
const learnerPages = [
  '/apply/', '/learn/', '/my-learning/', '/my-learning/balance/',
  '/my-learning/change/', '/my-learning/payment/',
];

test.beforeEach(async ({ page, baseURL }) => {
  // Exercise local navigation without analytics or real account requests.
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === new URL(baseURL).origin ? route.continue() : route.abort();
  });
});

for (const width of [390, 1440]) {
  test('learning Home links keep their accessible names at ' + width + 'px', async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const path of [...learningPages, ...learnerPages]) {
      await test.step(path, async () => {
        await page.goto(path, { waitUntil: 'domcontentloaded' });
        const link = page.locator('a.brand-lockup');
        const identity = learnerPages.includes(path) ? 'suyogjoshi.com' : 'Software Signal by Suyog Joshi';
        await expect(link).toBeVisible();
        await expect(link).toHaveAccessibleName(identity + ' — Home');
        await expect(link.locator('.brand-mark')).toHaveAttribute('aria-hidden', 'true');
        expect(await link.evaluate(a => a.href)).toBe(new URL('/', baseURL).href);
      });
    }
    const home = page.locator('a.brand-lockup');
    await home.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/');
  });
}

test('a nested missing URL keeps the 404 footer Support destination at the site root', async ({ page }) => {
  // The static test server lacks custom 404 handling. Serve the real error
  // document at the missing URL so the browser resolves relative links there.
  await page.route('**/writing/missing/', route => route.fulfill({
    status: 404, path: '404.html', contentType: 'text/html',
  }));
  const response = await page.goto('/writing/missing/');
  expect(response.status()).toBe(404);
  await page.locator('footer').getByRole('link', { name: 'Support', exact: true }).click();
  await expect(page).toHaveURL('/support/');
  await expect(page.locator('#support-title')).toBeVisible();
});
