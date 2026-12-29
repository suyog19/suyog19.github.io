const { test, expect } = require('@playwright/test');

const dev = 'https://dev.suyogjoshi.com';
const api = 'https://api-dev.suyogjoshi.com/products/PTN/waitlist';
const address = 'synthetic@example.invalid';
const accepted = { status: 202, json: { status: 'accepted' } };

// Serve the checkout at the exact approved origin. Block every other request.
async function simulate(page, baseURL, responses = [], origin = dev) {
  const calls = [];
  const external = [];
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === origin) {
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

test('Dev requires a valid test address and consent and isolates PTN preferences', async ({ page, baseURL }) => {
  const { calls } = await simulate(page, baseURL);
  await page.goto(dev + '/ptn/');
  const email = page.locator('#email');
  const consent = page.locator('#consent');
  const submit = page.locator('#preview-submit');
  await expect(consent).not.toBeChecked();
  await email.fill('ordinary@example.invalid');
  await submit.click();
  await expect(email).toBeFocused();
  await email.fill(address.toUpperCase());
  await submit.click();
  await expect(consent).toBeFocused();
  expect(calls).toHaveLength(0);

  await page.locator('#role').selectOption('developer');
  await page.locator('[value="ai-se"]').check();
  await page.locator('[value="cloud"]').check();
  await consent.check();
  await submit.evaluate(el => { el.click(); el.click(); });
  await expect(page.getByRole('status')).toContainText('No email was sent');
  expect(calls).toHaveLength(1);
  expect(calls[0].url()).toBe(api);
  expect(calls[0].method()).toBe('POST');
  expect(calls[0].postDataJSON()).toEqual({
    email: address, consent: true, consentVersion: 'PTN-v1', source: 'ptn',
    additionalData: { professionalRole: 'developer', interests: ['ai-se', 'cloud'] }
  });
  await expect(email).toHaveValue('');
  await expect(consent).not.toBeChecked();
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, '']);
  await email.fill(address);
  await page.locator('#resend').click();
  await expect.poll(() => calls.length).toBe(2);
  expect(calls[1].url()).toBe(api + '/resend');
  expect(calls[1].postDataJSON()).toEqual({ email: address });
});

test('retain values on retry and require the exact neutral response', async ({ page, baseURL }) => {
  const { calls } = await simulate(page, baseURL, [
    { status: 400 }, { status: 429 }, { status: 503 }, 'offline', {status: 200, json: {status: 'accepted'}},
    { status: 202, json: { status: 'other' } }, accepted,
  ]);
  await page.goto(dev + '/ptn/');
  await page.locator('#email').fill(address);
  await page.locator('#consent').check();
  for (const message of ['consent', 'minute', 'unavailable', 'connection', 'unavailable', 'unavailable']) {
    await page.locator('#preview-submit').click();
    await expect(page.getByRole('status')).toContainText(message);
    await expect(page.locator('#email')).toHaveValue(address);
    await expect(page.locator('#consent')).toBeChecked();
  }
  await page.locator('#email').press('Enter');
  await expect(page.getByRole('status')).toContainText('simulation');
  expect(calls).toHaveLength(7);
  expect(calls[6].postDataJSON().additionalData).toEqual({interests: []});
});

test('outside Dev the preview cannot submit', async ({ page, baseURL }) => {
  const { calls } = await simulate(page, baseURL, [], baseURL);
  await page.goto('/ptn/');
  await page.locator('#email').fill(address);
  await page.locator('#consent').check();
  await page.locator('#preview-submit').click();
  await expect(page.getByRole('status')).toContainText('Demo complete');
  await expect(page.locator('#resend')).toBeHidden();
  expect(calls).toHaveLength(0);
});

async function returnToForm(page) {
  await page.locator('#return-to-form').click();
  await expect(page).toHaveURL(dev + '/ptn/#waitlist');
  await expect(page.locator('#proof-panel')).toBeHidden();
  await expect(page.locator('#proof-action')).toBeDisabled();
  await expect(page.locator('#form-result')).toBeHidden();
  await expect(page.locator('#demo-heading')).toHaveText('Join the early-access waitlist');
  await expect(page.locator('#interest-form')).toHaveAttribute('aria-describedby', 'demo-note');
  await expect(page.locator('#demo-note')).toBeVisible();
  await expect(page.locator('#email')).toBeFocused();
  await expect(page.locator('#email')).toHaveValue('');
  await expect(page.locator('#registration input:checked')).toHaveCount(0);
  await expect(page.locator('#preview-submit')).toBeEnabled();
  await expect(page.locator('#resend')).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const purpose of ['confirm', 'withdraw']) {
  test(purpose + ' strips proof before loading resources and requires activation', async ({ page, baseURL }) => {
    const { calls, external } = await simulate(page, baseURL);
    const token = 'a'.repeat(43);
    await page.goto(dev + '/ptn/#' + purpose + '=' + token);
    await expect(page).toHaveURL(dev + '/ptn/');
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
    await returnToForm(page);
    expect(calls).toHaveLength(1);
    expect(external).toEqual([]);
    await page.reload();
    await expect(page.locator('#proof-panel')).toBeHidden();
    expect(calls).toHaveLength(1);
  });
}

test('approved inbox journey submits only to Dev and keeps eligibility private', async ({ page, baseURL }) => {
  const { calls, external } = await simulate(page, baseURL);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(dev + '/ptn/');
  const email = page.locator('#email');
  await expect(page.locator('#test-info')).toContainText('anytime');
  await expect(page.locator('#demo-note')).toContainText('synthetic@example.invalid');
  await expect(page.locator('#demo-note')).toContainText('Repeat signup sends no new link');
  await expect(page.locator('#resend-note')).toContainText('including signup');
  await expect(page.locator('body')).not.toContainText('Dev test window');
  const inbox = 'tester+waitlist@example.org';
  await email.fill(inbox.toUpperCase());
  await page.locator('#consent').check();
  await page.locator('#preview-submit').click();
  const status = page.getByRole('status');
  await expect(status).toContainText('Confirmation required');
  await expect(status).toContainText('then choose Confirm registration');
  await expect(status).not.toContainText(inbox);
  expect(calls[0].postDataJSON().email).toBe(inbox);
  expect(calls[0].url()).toBe(api);
  await email.fill(inbox);
  await page.locator('#resend').click();
  await expect(status).toContainText('24 hours between requests');
  expect(calls[1].postDataJSON()).toEqual({ email: inbox });
  expect(calls[1].url()).toBe(api + '/resend');
  expect(external.filter(host => !['fonts.googleapis.com', 'fonts.gstatic.com'].includes(host))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
