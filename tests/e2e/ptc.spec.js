const { test, expect } = require('@playwright/test');

test.beforeEach(async ({ page, baseURL }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Keep analytics initialization in the HTML without sending test traffic.
  const origin = new URL(baseURL).origin;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    return route.fulfill({ status: 200, body: '', contentType: url.pathname.endsWith('.css')
      || url.hostname === 'fonts.googleapis.com' ? 'text/css' : 'text/javascript' });
  });
});

test('direct access only, anchored navigation and mobile reading order', async ({ page }) => {
  await page.goto('/ptc/');
  await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'auto');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex,\s*nofollow/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://suyogjoshi.com/ptc/');
  await expect(page.locator('main h1')).toHaveCount(1);
  await expect(page.getByRole('form')).toHaveAccessibleName(/early-access/);
  const menu = page.locator('#nav-toggle');
  for (const width of [1440, 1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(page.locator('#nav')).toBeVisible({ visible: width > 850 });
    const layout = await page.evaluate(() => {
      const preview = document.querySelector('main article').getBoundingClientRect();
      const backing = document.querySelector('.preview-back').getBoundingClientRect();
      const caption = document.querySelector('.preview-caption');
      const heading = document.querySelector('h1').getBoundingClientRect();
      return {
        captionClear: caption.getBoundingClientRect().top > backing.bottom,
        overflow: document.documentElement.scrollWidth > innerWidth,
        stacked: preview.top >= heading.bottom,
        links: [...document.links].every(link => link.hash && document.getElementById(link.hash.slice(1))),
      };
    });
    expect(layout).toEqual({ captionClear: true, overflow: false, stacked: width <= 850, links: true });
  }
  await menu.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await menu.click();
  await page.locator('#nav a[href="#waitlist"]').click();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(page).toHaveURL(/\/ptc\/#waitlist$/);
  await expect(page.locator('#waitlist')).toBeInViewport();
});

test('only email is required and demo values never leave the controls', async ({ page }) => {
  await page.goto('/ptc/');
  const email = page.locator('#email');
  const button = page.locator('#preview-submit');
  const result = page.getByRole('status');
  await expect(button).toBeEnabled();
  await expect(page.locator('form, #interest-form [name]')).toHaveCount(0);

  const requests = [];
  page.on('request', request => requests.push(request.url()));
  const snapshot = () => page.evaluate(() => ({
    local: { ...localStorage },
    session: { ...sessionStorage },
    cookies: document.cookie,
    analytics: (window.dataLayer || []).map(entry => Array.from(entry).slice(0, 2)),
    url: location.href,
  }));
  const before = await snapshot();

  await button.click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#email-error')).toBeVisible();
  await email.fill('not-an-address');
  await email.press('Enter');
  await expect(result).toBeHidden();
  await expect(page.locator('#email-error')).toContainText('valid email');
  await email.fill('demo@example.invalid');
  await email.press('Enter');
  await expect(result).toBeFocused();
  await expect(result).toContainText(/no registration/i);
  await expect(result).toContainText(/no information.*saved.*transmitted/i);

  await page.locator('#role').selectOption({ index: 2 });
  await page.locator('#challenge').fill('Synthetic text for the offline demonstration.');
  for (const box of await page.getByRole('checkbox').all()) await box.check();
  await expect(result).toBeHidden();
  await expect(page.locator('input:checked')).toHaveCount(7);
  await button.click();
  await expect(result).toBeFocused();
  expect(await snapshot()).toEqual(before);
  expect(requests).toEqual([]);
});

test('no-JS fallback has usable links and no submission route', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, javaScriptEnabled: false, viewport: { width: 320, height: 760 } });
  try {
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(baseURL).origin
      ? route.continue() : route.fulfill({ status: 200, body: '', contentType: 'text/css' }));
    await page.goto('/ptc/');
    await expect(page.locator('#nav')).toBeVisible();
    await page.locator('#nav a[href="#waitlist"]').click();
    await expect(page.locator('noscript p')).toBeVisible();
    await expect(page.locator('#preview-submit')).toBeDisabled();
    await expect(page.locator('form')).toHaveCount(0);
    const requests = [];
    page.on('request', request => requests.push(request.url()));
    await page.locator('#email').fill('demo@example.invalid');
    await page.locator('#email').press('Enter');
    await page.locator('#pilot').press('Space');
    await expect(page.locator('#pilot')).toBeChecked();
    expect(requests).toEqual([]);
    await expect(page).toHaveURL(/\/ptc\/#waitlist$/);
  } finally {
    await page.close();
  }
});
