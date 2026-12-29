const { test, expect } = require('@playwright/test');

const dev = 'https://dev.suyogjoshi.com';
const api = 'https://api-dev.suyogjoshi.com/products/PTC/waitlist';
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

test('synthetic registration requires consent and sends only the frozen schema', async ({ page, baseURL }) => {
  const { calls, external } = await simulate(page, baseURL);
  await page.goto(dev + '/ptc/');
  const join = page.locator('#join-waitlist');
  await expect(join).toHaveAccessibleDescription(/confirmation email within 24 hours.*Confirm registration/);
  const consent = page.locator('#consent');
  await expect(consent).not.toBeChecked();
  await expect(consent).toHaveAccessibleName(/pilot.*my email.*pilot opportunities/);
  await expect(page.locator('#pilot')).toHaveCount(0);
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
  await expect(page.locator('#email')).toHaveValue('');
  await page.locator('#email').fill(address);
  await page.locator('#resend').click();
  await expect.poll(() => calls.length).toBe(2);
  await expect(page.getByRole('status')).toContainText('Wait 24 hours between link requests');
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
  const button = page.locator('#join-waitlist');
  for (const expected of ['current consent', 'Wait a minute', 'unavailable', 'connection', 'unavailable', 'simulation', 'simulation']) {
    await button.evaluate(el => { el.click(); el.click(); });
    await expect(page.getByRole('status')).toContainText(expected);
    const retry = !expected.includes('simulation');
    await expect(page.locator('#email')).toHaveValue(retry ? address : '');
    await expect(page.locator('#consent')).toBeChecked({ checked: retry });
    if (!retry) {
      await page.locator('#email').fill(address);
      await page.locator('#consent').check();
    }
  }
  expect(calls).toHaveLength(7);
  expect(calls[0].postDataJSON().additionalData).toEqual({ interests: [], pilotInterest: true });
});

async function returnToForm(page) {
  await page.locator('#return-to-form').click();
  await expect(page).toHaveURL(dev + '/ptc/#waitlist');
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
    await page.goto(dev + '/ptc/#' + purpose + '=' + token);
    await expect(page).toHaveURL(dev + '/ptc/');
    const button = page.locator('#proof-action');
    await expect(button).toBeEnabled();
    const note = page.locator('#proof-note');
    if (purpose === 'withdraw') {
      await expect(button).toHaveAccessibleName('Leave the waitlist');
      await expect(note).toContainText('Opening this page alone changes nothing');
      await expect(note).not.toContainText('24 hours');
      await expect(page.locator('#email')).toBeHidden();
    } else {
      await expect(note).toContainText('24 hours');
    }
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

test('malformed and mixed-purpose fragments are discarded', async ({ page, baseURL }) => {
  const { calls, external } = await simulate(page, baseURL);
  for (const fragment of ['confirm=short', 'withdraw=' + 'a'.repeat(43) + '&confirm=bad']) {
    await page.goto(dev + '/ptc/#' + fragment);
    await expect(page).toHaveURL(dev + '/ptc/');
    await expect(page.locator('#proof-note')).toContainText('incomplete');
    await expect(page.locator('#proof-action')).toBeHidden();
    await returnToForm(page);
  }
  expect(calls).toHaveLength(0);
  expect(external).toEqual([]);
});

test('an unavailable link outside supported origins cannot submit', async ({ page, baseURL }) => {
  const { calls, external } = await simulate(page, baseURL, [], baseURL);
  await page.goto(baseURL + '/ptc/#confirm=' + 'a'.repeat(43));
  await expect(page).toHaveURL(baseURL + '/ptc/');
  await expect(page.locator('#proof-note')).toContainText('unavailable here');
  await expect(page.locator('#proof-action')).toBeHidden();
  await page.locator('#return-to-form').press('Enter');
  await expect(page.locator('#waitlist-heading')).toBeFocused();
  await expect(page.locator('#waitlist-note')).toContainText('unavailable here');
  await expect(page.locator('#registration')).toBeHidden();
  expect(calls).toHaveLength(0);
  expect(external).toEqual([]);
});

test('return after a rejected action clears previous details and requires new consent', async ({ page, baseURL }) => {
  const { calls } = await simulate(page, baseURL, [{ status: 400, json: {} }]);
  await page.goto(dev + '/ptc/');
  await page.locator('#email').fill(address);
  await page.locator('#role').selectOption({ index: 2 });
  await page.locator('#challenge').fill('Synthetic challenge');
  await page.locator('#consent').check();
  await page.goto(dev + '/ptc/#confirm=' + 'a'.repeat(43));
  await page.locator('#proof-action').click();
  await expect(page.getByRole('status')).toContainText('Check your original link');
  await returnToForm(page);
  await expect(page.locator('#role')).toHaveValue('');
  await expect(page.locator('#challenge')).toHaveValue('');
  await page.locator('#email').fill(address);
  await page.locator('#join-waitlist').click();
  await expect(page.locator('#consent')).toBeFocused();
  expect(calls).toHaveLength(1);
  await page.locator('#consent').check();
  await page.locator('#join-waitlist').click();
  await expect(page.getByRole('status')).toContainText('simulation');
  expect(calls.map(call => call.url())).toEqual([api + '/confirm', api]);
});

test('navigation interrupts an outstanding withdrawal and permits a fresh request', async ({ page, baseURL }) => {
  const { calls } = await simulate(page, baseURL);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(dev + '/ptc/#withdraw=' + 'b'.repeat(43));
  await page.route(api + '/withdraw', async route => {
    calls.push(route.request());
    // Leave the simulated response pending until the client aborts it.
  });
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = (url, options) => {
      options.signal.addEventListener('abort', () => { window.aborted = true; });
      return original(url, options);
    };
  });
  await page.locator('#proof-action').click();
  await expect.poll(() => calls.length).toBe(1);
  await expect(page.locator('#return-to-form')).toBeHidden();
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide')));
  expect(await page.evaluate(() => window.aborted)).toBe(true);
  await page.goto(dev + '/ptc/');
  await page.locator('#email').fill(address);
  await page.locator('#resend').click();
  await expect(page.getByRole('status')).toContainText('simulation');
  expect(calls.map(call => call.url())).toEqual([api + '/withdraw', api + '/resend']);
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
    await page.locator('#join-waitlist').click();
    await expect(page.locator('#email-error')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.goto(dev + '/ptc/#withdraw=' + 'c'.repeat(43));
  await expect(page.locator('#proof-action')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(page.locator('#email')).toBeHidden();
  expect(calls).toHaveLength(0);
});

test('approved inbox journey submits only to Dev and keeps eligibility private', async ({ page, baseURL }) => {
  const { calls, external } = await simulate(page, baseURL);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(dev + '/ptc/');
  const email = page.locator('#email');
  await expect(page.locator('#waitlist-note')).toContainText('anytime');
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
  await page.goto(live + '/ptc/#waitlist');
  await expect(page.locator('#registration')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/approved Dev|simulation|testing only|test form|demo only/i);
  await page.locator('#email').fill('member+interest@example.org');
  await page.locator('#join-waitlist').click();
  await expect(page.locator('#consent')).toBeFocused();
  expect(calls).toHaveLength(0);
  await page.locator('#consent').check();
  await page.locator('#role').selectOption({ index: 1 });
  await page.locator('.check-grid input').first().check();
  await page.locator('#challenge').fill('Keeping up with breaking changes');
  await page.locator('#join-waitlist').click();
  await expect(page.getByRole('status')).toContainText('Confirmation required');
  expect(calls).toHaveLength(1);
  expect(calls[0].url()).toBe(liveApi);
  const body = calls[0].postDataJSON();
  expect(body.consentVersion).toBe('PTC-v1');
  expect(body.source).toBe('ptc');
  expect(body.additionalData.interests).toHaveLength(1);
  expect(body.additionalData.professionalRole).toBeTruthy();
  expect(body.additionalData.pilotInterest).toBe(true);
  expect(body.additionalData.biggestChallenge).toBe('Keeping up with breaking changes');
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
      await page.goto(live + '/ptc/#' + purpose + '=' + value.repeat(43));
      await expect(page.locator('#proof-action')).toBeVisible();
      await expect(page.locator('#proof-action')).toHaveText(
        purpose === 'confirm' ? 'Confirm registration' : 'Leave the waitlist');
      await expect(page).toHaveURL(live + '/ptc/');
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
