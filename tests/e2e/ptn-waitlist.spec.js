const { test, expect } = require('@playwright/test');

const dev = 'https://dev.suyogjoshi.com';
const api = 'https://api-dev.suyogjoshi.com/products/PTN/waitlist';
const address = 'synthetic@example.invalid';
const live = 'https://suyogjoshi.com';
const liveApi = api.replace('api-dev.', 'api.');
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
    } else if (req.url().startsWith(origin === live ? liveApi : api)) {
      calls.push(req);
      const response = responses.shift() || accepted;
      if (response === 'offline') return route.abort();
      await route.fulfill({ ...response, headers: { 'access-control-allow-origin': origin } });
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
  const submit = page.locator('#join-waitlist');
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
    await page.locator('#join-waitlist').click();
    await expect(page.getByRole('status')).toContainText(message);
    await expect(page.locator('#email')).toHaveValue(address);
    await expect(page.locator('#consent')).toBeChecked();
  }
  await page.locator('#email').press('Enter');
  await expect(page.getByRole('status')).toContainText('simulation');
  expect(calls).toHaveLength(7);
  expect(calls[6].postDataJSON().additionalData).toEqual({interests: []});
});

test('unsupported origins cannot submit', async ({ page, baseURL }) => {
  const { calls } = await simulate(page, baseURL, [], baseURL);
  await page.goto('/ptn/');
  await expect(page.locator('#waitlist-note')).toContainText('unavailable here');
  await expect(page.locator('#registration')).toBeHidden();
  await expect(page.locator('#join-waitlist')).toBeDisabled();
  expect(calls).toHaveLength(0);
});

async function returnToForm(page) {
  await page.locator('#return-to-form').click();
  await expect(page).toHaveURL(dev + '/ptn/#waitlist');
  await expect(page.locator('#proof-panel')).toBeHidden();
  await expect(page.locator('#proof-action')).toBeDisabled();
  await expect(page.locator('#form-result')).toBeHidden();
  await expect(page.locator('#waitlist-heading')).toHaveText('Join the early-access waitlist');
  await expect(page.locator('#interest-form')).toHaveAttribute('aria-describedby', 'waitlist-note');
  await expect(page.locator('#waitlist-note')).toBeVisible();
  await expect(page.locator('#email')).toBeFocused();
  await expect(page.locator('#email')).toHaveValue('');
  await expect(page.locator('#registration input:checked')).toHaveCount(0);
  await expect(page.locator('#join-waitlist')).toBeEnabled();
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
    await expect(page.locator('#email')).toBeHidden();
    await expect(page.locator('#return-to-form')).toBeHidden();
    await expect(page.locator('#product-overview')).toBeVisible();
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
  await expect(page.locator('#access-info')).toContainText('anytime');
  await expect(page.locator('#waitlist-note')).toContainText('synthetic@example.invalid');
  await expect(page.locator('#waitlist-note')).toContainText('Repeat signup sends no new link');
  await expect(page.locator('#resend-note')).toContainText('including signup');
  await expect(page.locator('body')).not.toContainText('Dev test window');
  const inbox = 'tester+waitlist@example.org';
  await email.fill(inbox.toUpperCase());
  await page.locator('#consent').check();
  await page.locator('#join-waitlist').click();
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

test('production accepts real preferences, verifies consent and keeps Dev separate', async ({ page, baseURL }) => {
  const { calls } = await simulate(page, baseURL, [], live);
  await page.goto(live + '/ptn/#waitlist');
  await expect(page.locator('#registration')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/approved Dev|simulation|testing only|test form|demo only/i);
  await page.locator('#email').fill('member+interest@example.org');
  await page.locator('#join-waitlist').click();
  await expect(page.locator('#consent')).toBeFocused();
  expect(calls).toHaveLength(0);
  await page.locator('#consent').check();
  await page.locator('#role').selectOption({ index: 1 });
  await page.locator('.check-grid input').first().check();
  await page.locator('#join-waitlist').click();
  await expect(page.getByRole('status')).toContainText('Confirmation required');
  expect(calls).toHaveLength(1);
  expect(calls[0].url()).toBe(liveApi);
  const body = calls[0].postDataJSON();
  expect(body.consentVersion).toBe('PTN-v1');
  expect(body.source).toBe('ptn');
  expect(body.additionalData.interests).toHaveLength(1);
  expect(body.additionalData.professionalRole).toBeTruthy();
  expect(body.additionalData).toEqual({ professionalRole: 'developer', interests: ['ai'] });
  await expect(page.locator('#email')).toHaveValue('');
  await expect(page.locator('#consent')).not.toBeChecked();
  await page.locator('#email').fill('member+interest@example.org');
  await page.locator('#resend').click();
  await expect(page.getByRole('status')).toContainText('24 hours');
  expect(calls[1].url()).toBe(liveApi + '/resend');
  expect(calls[1].postDataJSON()).toEqual({ email: 'member+interest@example.org' });
});

for (const purpose of ['confirm', 'withdraw']) {
  test('production ' + purpose + ' requires explicit activation and never asks for the email again', async ({ page, baseURL }) => {
    const { calls, external } = await simulate(page, baseURL, [
      { status: 202, json: { status: 'accepted', applied: true } }, accepted,
    ], live);
    for (const value of ['b', 'c']) {
      await page.goto(live + '/ptn/#' + purpose + '=' + value.repeat(43));
      await expect(page.locator('#proof-action')).toBeVisible();
      await expect(page.locator('#proof-action')).toHaveText(
        purpose === 'confirm' ? 'Confirm registration' : 'Leave the waitlist');
      await expect(page).toHaveURL(live + '/ptn/');
      await expect(page.locator('#email')).toBeHidden();
      expect(calls).toHaveLength(value === 'b' ? 0 : 1);
      await page.locator('#proof-action').evaluate(button => { button.click(); button.click(); });
      if (value === 'b') {
        await expect(page.locator('#waitlist-heading')).toContainText(
          purpose === 'confirm' ? 'registration is confirmed' : 'have left the waitlist');
        await expect(page.locator('#return-to-form')).toBeHidden();
      } else {
        await expect(page.getByRole('status')).toContainText('expired');
        await expect(page.locator('#return-to-form')).toBeVisible();
      }
      await expect(page.getByRole('status')).toBeFocused();
      await expect(page.locator('#product-overview')).toBeVisible();
      expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, '']);
      await expect(page.locator('#email')).toBeHidden();
    }
    expect(calls.map(call => call.url())).toEqual([liveApi + '/' + purpose, liveApi + '/' + purpose]);
    expect(external).toEqual([]);
  });
}
