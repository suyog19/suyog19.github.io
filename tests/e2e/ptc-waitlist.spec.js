const { test, expect } = require('@playwright/test');

const dev = 'https://dev.suyogjoshi.com';
const api = 'https://api-dev.suyogjoshi.com/products/PTC/waitlist';
const address = 'synthetic@example.invalid';
const accepted = { status: 202, json: { status: 'accepted' } };

// Serve the checkout at the exact approved origin. Block every other request.
async function simulate(page, baseURL, responses = []) {
  const calls = [];
  const external = [];
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === dev) {
      const file = await route.fetch({ url: baseURL + url.pathname, maxRedirects: 0 });
      await route.fulfill({ response: file });
    } else if (req.url().startsWith(api)) {
      calls.push(req);
      const response = responses.shift() || accepted;
      if (response === 'offline') return route.abort();
      await route.fulfill({ ...response, headers: { 'access-control-allow-origin': dev } });
    } else {
      external.push(url.hostname);
      await route.fulfill({ contentType: 'text/css', body: '' });
    }
  });
  return { calls, external };
}

test.beforeEach(async ({ baseURL }) => {
  test.skip(!['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname), 'Use local checkout fixtures only');
});

test('synthetic registration requires consent and sends only the frozen schema', async ({ page, baseURL }) => {
  const { calls, external } = await simulate(page, baseURL);
  await page.goto(dev + '/ptc/');
  const join = page.locator('#preview-submit');
  const consent = page.locator('#consent');
  await expect(consent).not.toBeChecked();
  await expect(page.locator('form, #interest-form [name]')).toHaveCount(0);
  await page.locator('#email').fill('other@example.invalid');
  await join.click();
  await expect(page.locator('#email')).toBeFocused();
  await page.locator('#email').fill('Synthetic@example.invalid');
  await join.click();
  await expect(consent).toBeFocused();
  await consent.check();
  await page.locator('#challenge').fill('unapproved fixture');
  await join.click();
  await expect(page.locator('#challenge')).toBeFocused();
  expect(calls).toHaveLength(0);

  await page.locator('#challenge').fill('Synthetic challenge');
  await page.locator('#role').selectOption({ index: 2 });
  await page.locator('[value="monitoring"], [value="research"]').evaluateAll(nodes => nodes.forEach(node => node.click()));
  await page.locator('#pilot').check();
  await join.click();
  await expect(page.getByRole('status')).toContainText('No email was sent');
  expect(calls).toHaveLength(1);
  expect(calls[0].url()).toBe(api);
  expect(calls[0].method()).toBe('POST');
  expect(calls[0].postDataJSON()).toEqual({
    email: address, consent: true, consentVersion: 'PTC-v1', source: 'ptc',
    additionalData: {
      professionalRole: 'technical lead', interests: ['monitoring', 'research'],
      biggestChallenge: 'Synthetic challenge', pilotInterest: true,
    },
  });
  expect(external.filter(host => host !== 'fonts.googleapis.com' && host !== 'fonts.gstatic.com')).toEqual([]);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie, Boolean(window.dataLayer)])).toEqual([0, 0, '', false]);
  await page.locator('#resend').click();
  await expect.poll(() => calls.length).toBe(2);
  expect(calls[1].url()).toBe(api + '/resend');
  expect(calls[1].postDataJSON()).toEqual({ email: address });
});

test('retries retain inputs, ignore repeated activation and require an accepted response', async ({ page, baseURL }) => {
  const { calls } = await simulate(page, baseURL, [
    { status: 400, json: { code: 'INVALID_REQUEST' } },
    { status: 429, json: {} }, { status: 503, json: {} }, 'offline', { status: 202, json: {} },
  ]);
  await page.goto(dev + '/ptc/');
  await page.locator('#email').fill(address);
  await page.locator('#consent').check();
  const button = page.locator('#preview-submit');
  for (const expected of ['current consent', 'Wait a minute', 'unavailable', 'connection', 'unavailable', 'simulation', 'simulation']) {
    await button.evaluate(el => { el.click(); el.click(); });
    await expect(page.getByRole('status')).toContainText(expected);
    await expect(page.locator('#email')).toHaveValue(address);
    await expect(page.locator('#consent')).toBeChecked();
  }
  expect(calls).toHaveLength(7);
  expect(calls[0].postDataJSON().additionalData).toEqual({ interests: [], pilotInterest: false });
});

for (const purpose of ['confirm', 'withdraw']) {
  test(purpose + ' strips proof before loading resources and requires activation', async ({ page, baseURL }) => {
    const { calls, external } = await simulate(page, baseURL);
    const token = 'a'.repeat(43);
    await page.goto(dev + '/ptc/#' + purpose + '=' + token);
    await expect(page).toHaveURL(dev + '/ptc/');
    const button = page.locator('#proof-action');
    await expect(button).toBeEnabled();
    expect(calls).toHaveLength(0);
    expect(external).toEqual([]);
    await button.click();
    await expect(page.getByRole('status')).toContainText('If your link was valid and current');
    await expect(button).toBeHidden();
    expect(calls).toHaveLength(1);
    expect(calls[0].url()).toBe(api + '/' + purpose);
    expect(calls[0].postDataJSON()).toEqual({ token });
    expect(calls[0].headers().referer).toBeUndefined();
    expect(calls[0].headers().cookie).toBeUndefined();
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, Boolean(window.dataLayer)])).toEqual([0, 0, false]);
    await page.reload();
    await expect(page.locator('#proof-panel')).toBeHidden();
    expect(calls).toHaveLength(1);
  });
}

test('malformed and mixed-purpose fragments are discarded', async ({ page, baseURL }) => {
  const { calls, external } = await simulate(page, baseURL);
  for (const fragment of ['confirm=short', 'withdraw=' + 'a'.repeat(43) + '&confirm=bad']) {
    await page.goto(dev + '/ptc/#' + fragment);
    await expect(page).toHaveURL(dev + '/ptc/');
    await expect(page.locator('#proof-note')).toContainText('incomplete');
    await expect(page.locator('#proof-action')).toBeHidden();
  }
  expect(calls).toHaveLength(0);
  expect(external).toEqual([]);
});

test('mock registration followed by a separate explicit confirmation and withdrawal', async ({ page, baseURL }) => {
  const { calls } = await simulate(page, baseURL);
  await page.goto(dev + '/ptc/');
  await page.locator('#email').fill(address);
  await page.locator('#consent').check();
  await page.locator('#email').press('Enter');
  await expect(page.getByRole('status')).toContainText('simulation');
  for (const [index, purpose] of ['confirm', 'withdraw'].entries()) {
    await page.goto(dev + '/ptc/#' + purpose + '=' + 'b'.repeat(43));
    await expect(page.locator('#proof-note')).toBeFocused();
    expect(calls).toHaveLength(index + 1);
    await page.keyboard.press('Tab');
    await expect(page.locator('#proof-action')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status')).toContainText('If your link was valid');
    expect(calls.at(-1).url()).toBe(api + '/' + purpose);
  }
  expect(calls).toHaveLength(3);
});

test('small screens fit registration, validation and withdrawal without clipping', async ({ page, baseURL }) => {
  const { calls } = await simulate(page, baseURL);
  await page.goto(dev + '/ptc/');
  for (const width of [1440, 1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.locator('#preview-submit').click();
    await expect(page.locator('#email-error')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.goto(dev + '/ptc/#withdraw=' + 'c'.repeat(43));
  await expect(page.locator('#proof-action')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(calls).toHaveLength(0);
});
