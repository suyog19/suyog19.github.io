const { test, expect } = require('@playwright/test');
const { readFile } = require('node:fs/promises');

const root = '/admin/product-waitlists';
const ptc = root + '/PTC';
const registrations = ptc + '/registrations';
const id = '12345678-1234-4234-a234-123456789abc';
const email = 'synthetic@example.invalid';
const row = {
  productId: 'PTC', waitlistId: id, status: 'CONFIRMED',
  createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-21T00:00:00Z'
};
const additionalData = {
  professionalRole: 'technical lead', pilotInterest: true, interests: ['learning', 'research'],
  biggestChallenge: '<img src=x onerror=alert(1)>'
};
const envelope = { items: [row], nextCursor: null };

test.beforeEach(({ baseURL }) => {
  test.skip(!['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname), 'Local fixture server only');
});

async function open(page, respond = () => null, path = '/admin/#waitlists') {
  const calls = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  await page.addInitScript(() => sessionStorage.setItem('sj_admin_access_token', 'synthetic-session'));
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    if (['localhost', '127.0.0.1'].includes(url.hostname)) return route.continue();
    if (url.origin === 'https://suyogjoshi.com') {
      return route.fallback();
    }
    if (!['https://api-dev.suyogjoshi.com', 'https://api.suyogjoshi.com'].includes(url.origin)) return route.abort();
    if (!path.startsWith(root)) return route.fulfill({ json: { items: [], user: { roles: ['ADMIN'] } } });
    const call = { path, origin: url.origin, params: Object.fromEntries(url.searchParams), method: req.method(),
      body: req.postDataJSON(), authorised: req.headers().authorization === 'Bearer synthetic-session' };
    calls.push(call);
    const custom = await respond(call);
    if (custom) return route.fulfill(custom);
    if (path === root) return route.fulfill({ json: { items: [{ productId: 'PTC', displayName: 'Personal Technology Companion' }] } });
    if (path === ptc + '/summary') {
      return route.fulfill({ json: { pending: 5, confirmed: 7, withdrawn: 2, pilotInterest: 3,
        interests: { monitoring: 1, lifecycle: 1, learning: 2, evaluation: 3, discovery: 0, research: 5 } } });
    }
    if (path === registrations || path === registrations + '/search') return route.fulfill({ json: envelope });
    if (path === registrations + '/' + id) return route.fulfill({ json: {
      ...row, consent: true, consentVersion: 'PTC-v1', consentedAt: row.createdAt, confirmedAt: row.updatedAt,
      additionalData, email, source: 'ptc'
    } });
    if (path === registrations + '/' + id + '/withdraw') return route.fulfill({ status: 204 });
    return route.fulfill({ status: 404 });
  });
  await page.goto(path);
  return { calls, errors };
}

test('product summary, UTC filters, empty continuation, exact search and confirmed withdrawal', async ({ page }) => {
  let withdrawn = false;
  const { calls, errors } = await open(page, call => {
    if (call.path.endsWith('/withdraw')) withdrawn = true;
    if (call.path === registrations && call.params.status && !call.params.cursor) {
      return { json: { items: [], nextCursor: 'opaque-position' } };
    }
    if (call.path === registrations && withdrawn) {
      return { json: { items: [{ ...row, status: 'WITHDRAWN' }], nextCursor: null } };
    }
  });
  await expect(page.locator('#wl-product option')).toHaveCount(1);
  await expect(page.locator('#wl-summary')).toContainText('7Confirmed');
  await expect(page.locator('#wl-interests')).toContainText('Research 5');
  await page.locator('#wl-state').selectOption('CONFIRMED');
  await page.locator('#wl-from').fill('2026-12-20');
  await page.locator('#wl-through').fill('2026-12-21');
  await page.locator('#wl-filters').getByRole('button', { name: 'Apply filters' }).click();
  await page.locator('#wl-next').click();
  await expect(page.locator('#wl-list button')).toBeVisible();
  expect(calls.at(-1).params).toEqual({ status: 'CONFIRMED', createdFrom: '2026-12-20T00:00:00Z',
    createdBefore: '2026-12-22T00:00:00.000Z', limit: '50', cursor: 'opaque-position' });
  await page.locator('#wl-email').fill(email);
  await page.getByRole('button', { name: 'Find by email' }).click();
  await expect(page.locator('#wl-status')).toContainText('Exact match');
  expect(calls.at(-1)).toMatchObject({ method: 'POST', path: registrations + '/search', body: { email }, params: {} });
  await page.locator('#wl-list button').press('Enter');
  const detail = page.locator('#wl-detail');
  await expect(detail).toBeFocused();
  await expect(detail).toContainText(additionalData.biggestChallenge);
  await expect(detail).toContainText('PTC-v1');
  await expect(detail.locator('img')).toHaveCount(0);
  expect(page.url()).not.toContain(email);
  expect(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage]))).not.toContain(email);
  await detail.getByRole('button').click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(withdrawn).toBe(false);
  await detail.getByRole('button').click();
  await page.getByRole('button', { name: 'Confirm withdrawal' }).click();
  await expect(page.locator('#wl-status')).toContainText('Registration withdrawn');
  expect(calls.find(call => call.path.endsWith('/withdraw'))).toMatchObject({
    method: 'POST', path: registrations + '/' + id + '/withdraw', body: {}
  });
  await expect(detail).not.toContainText(email);
  await expect(page.locator('#wl-list')).toContainText('Withdrawn');
  expect(calls.every(call => call.authorised)).toBe(true);
  expect(errors).toEqual([]);
});

test('CSV follows empty pages, quotes only allowed fields and flags partial without a cursor', async ({ page }) => {
  const { calls } = await open(page, call => {
    if (call.path !== ptc + '/export') return;
    if (!call.params.cursor) return { json: { items: [], partial: true, nextCursor: 'next' } };
    const item = { ...row, email: '+synthetic@example.invalid',
      additionalData: { ...additionalData, professionalRole: ' =A"B', pilotInterest: false } };
    return { json: { items: [item], nextCursor: null, partial: true } };
  });
  const download = page.waitForEvent('download');
  await page.locator('#wl-export').click();
  const csv = await readFile(await (await download).path(), 'utf8');
  expect(csv).toBe('"waitlistId","productId","status","createdAt","updatedAt","email","professionalRole","interests","pilotInterest"\r\n' +
    '"' + id + '","PTC","CONFIRMED","2026-12-20T00:00:00Z","2026-12-21T00:00:00Z","\'+synthetic@example.invalid","\' =A""B","learning|research","false"');
  await expect(page.locator('#wl-export-status')).toContainText('Partial export');
  expect(calls.at(-1).params).toEqual({ cursor: 'next', limit: '50' });
});

test('authorization failures clear private state and return to sign in', async ({ page }) => {
  await open(page, call => call.path.endsWith('/search') && { status: 401, json: { code: 'UNAUTHENTICATED' } });
  await page.locator('#wl-list button').click();
  await expect(page.locator('#wl-detail')).toContainText(email);
  await page.locator('#wl-email').fill(email);
  await page.getByRole('button', { name: 'Find by email' }).click();
  await expect(page.locator('#admin-login-panel')).toBeVisible();
  await expect(page.locator('#wl-detail')).not.toContainText(email);
  await expect(page.locator('#wl-email')).toHaveValue('');
  expect(await page.evaluate(() => sessionStorage.getItem('sj_admin_access_token'))).toBeNull();
});

test('responsive product view and keyboard inspection', async ({ page }) => {
  const { errors } = await open(page);
  await page.locator('#wl-list button').press('Enter');
  await expect(page.locator('#wl-detail')).toBeFocused();
  for (const width of [1440, 1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByRole('heading', { name: 'Product Waitlists' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (process.env.WAITLIST_SCREENSHOTS) {
      await page.screenshot({ path: '../742-admin-' + width + '.png', fullPage: true });
    }
  }
  expect(errors).toEqual([]);
});

test('a slow response cannot restore private data after changing tabs', async ({ page }) => {
  let release;
  const pause = new Promise(resolve => { release = resolve; });
  const { calls } = await open(page, async call => {
    if (call.path === registrations + '/' + id) await pause;
  });
  await page.locator('#wl-list button').click();
  await expect.poll(() => calls.at(-1).path).toBe(registrations + '/' + id);
  await page.locator('#admin-feedback-tab').click();
  release();
  await expect(page.locator('#wl-content')).toBeHidden();
  await expect(page.locator('#wl-list')).toBeEmpty();
  await page.locator('#admin-waitlists-tab').click();
  await expect(page.locator('#wl-list button')).toBeVisible();
  await expect(page.locator('#wl-detail')).not.toContainText(email);
});

test('disabled service allows explicit retry and a rate limit never retries on its own', async ({ page }) => {
  let unavailable = true;
  const { calls } = await open(page, call => {
    if (call.path === root && unavailable) return { status: 503, json: { code: 'UNAVAILABLE' } };
    if (call.path === registrations) return { status: 429, json: { code: 'RATE_LIMITED' } };
  });
  await expect(page.locator('#wl-status')).toContainText('unavailable');
  unavailable = false;
  await page.locator('#admin-refresh-current').click();
  await expect(page.locator('#wl-status')).toContainText('Rate limit');
  expect(calls.filter(call => call.path === registrations)).toHaveLength(1);
  await expect(page.locator('#wl-list')).toBeEmpty();
});

test('an override pointing at production cannot expose the waitlist tab or issue waitlist requests', async ({ page }) => {
  const { calls } = await open(page, undefined, '/admin/?apiBase=https://api.suyogjoshi.com#waitlists');
  await expect(page.locator('#admin-environment')).toHaveText('Production');
  await expect(page.locator('#admin-waitlists-tab')).toBeHidden();
  await expect(page.locator('#admin-waitlists-panel')).toBeHidden();
  expect(calls).toHaveLength(0);
});

test('export stops at the 100-row cap even with a continuation', async ({ page }) => {
  const { calls } = await open(page, call => {
    if (call.path !== ptc + '/export') return;
    const items = Array.from({ length: 50 }, () => ({ ...row, email }));
    return { json: { items, nextCursor: call.params.cursor ? 'stop' : 'continue', partial: true } };
  });
  const download = page.waitForEvent('download');
  await page.locator('#wl-export').click();
  const csv = await readFile(await (await download).path(), 'utf8');
  expect(csv.split('\r\n')).toHaveLength(101);
  await expect(page.locator('#wl-export-status')).toContainText('Partial export. 100');
  expect(calls.filter(call => call.path === ptc + '/export')).toHaveLength(2);
});

test('no session means no product access, including a direct link', async ({ page }) => {
  const calls = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['localhost', '127.0.0.1'].includes(url.hostname)) return route.continue();
    if (url.origin === 'https://suyogjoshi.com') {
      return route.fallback();
    }
    if (url.pathname.startsWith(root)) calls.push(url.pathname);
    return route.abort();
  });
  await page.goto('/admin/#waitlists');
  await expect(page.locator('#admin-login-panel')).toBeVisible();
  await expect(page.locator('#admin-waitlists-tab')).toBeHidden();
  expect(calls).toEqual([]);
});

const ptn = root + '/PTN';
const newsletter = { ...row, productId: 'PTN', email, additionalData: {
  professionalRole: 'developer', interests: ['ai-se', 'security']
} };

function catalogue(call) {
  if (call.path === root) return { json: { items: [
    { productId: 'PTN', displayName: 'Personal Tech Newsletter' },
    { productId: 'OTHER', displayName: 'Other' },
    { productId: 'PTC', displayName: 'Personal Technology Companion' }
  ] } };
  if (call.path === ptn + '/summary') return { json: {
    pending: 1, confirmed: 2, withdrawn: 0, pilotInterest: 0,
    interests: { ai: 2, 'ai-se': 1, se: 0, cloud: 1, data: 0, security: 1, leadership: 0, fintech: 2 }
  } };
}

test('newsletter selection isolates search, details, CSV and withdrawal', async ({ page }) => {
  const path = ptn + '/registrations';
  let withdrawn = false;
  const { calls, errors } = await open(page, call => {
    if (call.path === path || call.path === path + '/search') {
      return { json: { items: withdrawn ? [] : [newsletter], nextCursor: null } };
    }
    if (call.path === path + '/' + id) return { json: newsletter };
    if (call.path === ptn + '/export') return { json: { items: [newsletter], partial: false } };
    if (call.path === path + '/' + id + '/withdraw') {
      withdrawn = true;
      return { status: 204 };
    }
    return catalogue(call);
  });
  const selector = page.locator('#wl-product');
  await expect(selector.locator('option')).toHaveCount(2);
  await expect(selector).toHaveValue('PTC');
  await page.locator('#wl-from').fill('2026-12-20');
  await page.locator('#wl-list button').click();
  await expect(page.locator('#wl-detail')).toContainText(email);
  await selector.selectOption({ label: 'Personal Tech Newsletter' });
  await expect(page.locator('#wl-interests')).toContainText('Financial Technology 2');
  await expect(page.locator('#wl-summary')).not.toContainText('Pilot');
  await expect(page.locator('#wl-detail')).not.toContainText(email);
  await expect(page.locator('#wl-from')).toHaveValue('');
  await page.locator('#wl-email').fill(email);
  await page.getByRole('button', { name: 'Find by email' }).click();
  await expect(page.locator('#wl-status')).toContainText('Exact match');
  expect(calls.at(-1)).toMatchObject({ path: path + '/search', method: 'POST', body: { email } });
  await page.locator('#wl-list button').press('Enter');
  const detail = page.locator('#wl-detail');
  await expect(detail).toContainText('AI-Assisted Software Engineering, Cybersecurity & Privacy');
  await expect(detail).toContainText('developer');
  await expect(detail).not.toContainText(/Pilot|challenge/);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  const download = page.waitForEvent('download');
  await page.locator('#wl-export').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('ptn.csv');
  const csv = await readFile(await file.path(), 'utf8');
  expect(csv).toContain('"PTN"');
  expect(csv).toContain('"developer","ai-se|security"');
  expect(csv).not.toContain('pilotInterest');
  await detail.getByRole('button').click();
  await page.getByRole('button', { name: 'Confirm withdrawal' }).click();
  await expect(page.locator('#wl-status')).toContainText('Registration withdrawn');
  await expect(page.locator('#wl-list')).toContainText('No matching');
  await selector.selectOption('PTC');
  await expect(page.locator('#wl-email')).toHaveValue('');
  await expect(page.locator('#wl-interests')).toContainText('Research 5');
  await expect(page.locator('#wl-export-status')).toBeEmpty();
  expect(errors).toEqual([]);
});

test('a mismatched newsletter response cannot expose registrations from another product', async ({ page }) => {
  await open(page, call => call.path === ptn + '/registrations' ? { json: envelope } : catalogue(call));
  await page.locator('#wl-product').selectOption('PTN');
  await expect(page.locator('#wl-status')).toContainText('could not be verified');
  await expect(page.locator('#wl-list')).toBeEmpty();
});

test('a signed-in production admin uses the production waitlist API', async ({ page, baseURL }) => {
  await page.route('https://suyogjoshi.com/**', async route => {
    const url = new URL(route.request().url());
    return route.fulfill({ response: await route.fetch({ url: baseURL + url.pathname }) });
  });
  const { calls } = await open(page, undefined, 'https://suyogjoshi.com/admin/#waitlists');
  await expect(page.locator('#wl-product option')).toHaveCount(1);
  const address = 'reader+waitlist@example.org';
  await page.locator('#wl-email').fill(address);
  await page.getByRole('button', { name: 'Find by email' }).click();
  await expect.poll(() => calls.at(-1).path).toBe(registrations + '/search');
  expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { email: address }, params: {} });
  expect(page.url()).not.toContain('reader');
  expect(calls.every(call => call.origin === 'https://api.suyogjoshi.com' && call.authorised)).toBe(true);
});
