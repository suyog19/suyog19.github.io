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

for (const route of ['/ptc/', '/ptn/']) {
  test(`${route} header brand links to the homepage`, async ({ page }) => {
    await page.goto(route);
    const brand = page.locator('header .ptc-brand');
    await expect(brand).toHaveAccessibleName('Software Signal by Suyog Joshi — home');
    await brand.click();
    await expect(page).toHaveURL('/');
  });
}

test('public access, anchored navigation and mobile reading order', async ({ page }) => {
  await page.goto('/ptc/');
  await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'auto');
  await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://suyogjoshi.com/ptc/');
  await expect(page.locator('main h1')).toHaveCount(1);
  await expect(page.locator('#interest-form')).toHaveAccessibleName('Join the early-access waitlist');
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
        links: [...document.querySelectorAll('a[href]:not(.ptc-brand)')]
          .every(link => link.pathname === '/privacy/' || (link.hash && document.getElementById(link.hash.slice(1)))),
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

test('unsupported origins cannot submit', async ({ page }) => {
  await page.goto('/ptc/');
  await expect(page.locator('#waitlist-note')).toContainText('unavailable here');
  await expect(page.locator('#registration')).toBeHidden();
  await expect(page.locator('form, #interest-form [name]')).toHaveCount(0);
  await expect(page.getByText(/demo only/i)).toHaveCount(0);
});

test('no-JS fallback has usable links and no submission route', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, javaScriptEnabled: false, viewport: { width: 320, height: 760 } });
  try {
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(baseURL).origin
      ? route.continue() : route.fulfill({ status: 200, body: '', contentType: 'text/css' }));
    await page.goto('/ptc/');
    await expect(page.locator('#nav')).toBeVisible();
    await page.locator('#nav a[href="#waitlist"]').click();
    await expect(page.locator('#waitlist-note')).toBeVisible();
    await expect(page.locator('#join-waitlist')).toBeDisabled();
    await expect(page.locator('form')).toHaveCount(0);
    await expect(page.locator('#registration')).toBeHidden();
    await expect(page).toHaveURL(/\/ptc\/#waitlist$/);
  } finally {
    await page.close();
  }
});
