const { test, expect } = require('@playwright/test');

// Only the platform boundary is synthetic during the loopback integration run.
// The standard website suite exercises the transport with a closed local double.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const admin = readFileSync(join(__dirname, '../../js/admin.js'), 'utf8');
const storageKey = admin.match(/const TOKEN_KEY = '([^']+)'/)[1];
const devApi = admin.match(/return '(https:\/\/api-dev\.[^']+)'/)[1];
const prefix = '/admin/ptc/';

async function open(page, baseURL, response = null, directory = null) {
  expect(new URL(baseURL).hostname).toBe('127.0.0.1');
  const calls = [];
  await page.addInitScript(key => sessionStorage.setItem(key, 'fixture-admin'), storageKey);
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === baseURL) return route.continue();
    if (url.origin !== devApi) return route.abort();
    const path = url.pathname;
    expect(req.headers().authorization).toBe('Bearer fixture-admin');
    expect(url.search).not.toContain('fixture-admin');
    if (path === '/me') return route.fulfill({ json: { user: { roles: ['ADMIN'] } } });
    if (path === '/admin/users' && directory) return route.fulfill({ json: directory(url.searchParams) });
    if (path === '/admin/users') return route.fulfill({ json: { items: [
      { userId: 'fixture-customer', emailId: 'controlled@example.invalid', status: 'ACTIVE', roles: ['USER'] }
    ] } });
    if (!path.startsWith(prefix)) return route.fulfill({ json: { items: [] } });
    calls.push(path);
    if (response) return response(route);
    return route.fulfill({ json: { decisions: [] } });
  });
  await page.goto('/admin/#ptc');
  return calls;
}

test('Dev product entry is inside Admin and rejects stale access after navigation', async ({ page, baseURL }) => {
  let finish;
  const started = Promise.withResolvers();
  const pending = Promise.withResolvers();
  await open(page, baseURL, async route => {
    started.resolve();
    await pending.promise;
    return route.fulfill({ json: { decisions: [{ user_id: 'late-subject', permission: 'read' }] } });
  });
  await started.promise;
  await page.locator('[data-admin-view="configuration"]').first().click();
  pending.resolve();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#ptc-content')).not.toContainText('late-subject');
  await expect(page.locator('#admin-configuration-panel')).toBeVisible();
});

test('Denial is recoverable and renders no directory or management controls', async ({ page, baseURL }) => {
  const calls = await open(page, baseURL, route => route.fulfill({ status: 403, json: { message: 'private diagnostics' } }));
  await expect(page.locator('#ptc-status')).toContainText('permission');
  await expect(page.locator('#ptc-content')).toBeEmpty();
  await expect(page.locator('#ptc-status')).not.toContainText('private diagnostics');
  expect(calls).toEqual([prefix + 'access']);
  await page.locator('[data-admin-view="today"]').first().click();
  await expect(page.locator('#admin-overview-panel')).toBeVisible();
});

test('Search and inspect use the existing admin session and keep directory input out of URLs', async ({ page, baseURL }) => {
  await open(page, baseURL);
  const form = page.locator('#ptc-content form').first();
  await form.locator('input').first().fill('controlled@');
  await form.getByText('Search users').click();
  await page.locator('#ptc-content .ptc-results table button').first().click();
  await expect(page.locator('#ptc-content h3').last()).toContainText('fixture-customer');
  await expect(page.locator('#ptc-content').getByText('Grant Customer', { exact: true })).toBeVisible();
  await page.locator('#admin-logout').click();
  await expect(page.locator('#ptc-content')).toBeEmpty();
});

test('Restoring the Admin workspace after local logout clears the product view', async ({ page, baseURL }) => {
  const calls = await open(page, baseURL);
  await expect(page.locator('#ptc-content h2')).toBeVisible();
  await page.locator('[data-admin-view="configuration"]').first().click();
  await page.evaluate(key => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    sessionStorage.removeItem(key);
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  }, storageKey);
  await expect(page.locator('#admin-login-panel')).toBeVisible();
  await expect(page.locator('#ptc-content')).toBeEmpty();
  expect(calls).toEqual([prefix + 'access']);
});

test('An administrator finds a subject after the first directory page', async ({ page, baseURL }) => {
  const calls = [];
  const cursor = 'opaque+=/next';
  await open(page, baseURL, null, params => {
    calls.push(params.get('cursor'));
    return calls.length === 1 ? { items: [], nextCursor: cursor } : {
      items: [{ userId: 'later-subject', emailId: 'later@example.invalid', status: 'ACTIVE', roles: ['USER'] }],
      nextCursor: null,
    };
  });
  const form = page.locator('#ptc-content form').first();
  await form.locator('input').first().fill('later@');
  await form.getByText('Search users').click();
  const results = page.locator('#ptc-content .ptc-results');
  await expect(results).toContainText('later-subject');
  await results.locator('button').first().click();
  await expect(page.locator('#ptc-content h3').last()).toContainText('later-subject');
  expect(calls).toEqual([null, cursor]);
});

test('Protected model dispatch follows the saved Admin revision', async ({ page, baseURL }) => {
  let update;
  await open(page, baseURL, route => {
    const request = route.request();
    if (request.method() === 'POST') update = request.postDataJSON();
    if (request.url().endsWith('/access')) return route.fulfill({ json: { decisions: [] } });
    return route.fulfill({ json: {
      revision: update ? 4 : 3, reasons: ['maintenance'], development: {},
      settings: { resources: {}, tariff: {}, companion_dispatch: Boolean(update) },
    } });
  });
  await page.getByRole('button', { name: 'Policies', exact: true }).click();
  const toggle = page.locator('input[name="companion_dispatch"]');
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(() => update?.value.companion_dispatch).toBe(true);
  expect(update.expected).toBe(3);
  await expect(toggle).toBeChecked();
});

test('The founder reviews stage, headroom and obligations before an explicit budget decision', async ({ page, baseURL }) => {
  const received = [];
  const budget = {
    stage: 'DEV', state: 'Awaiting approval', currency: 'USD', dispatch: true, stopped: false,
    broker: 'Resolved locally', funding: 'Verified', expected: 'a'.repeat(64),
    roles: ['companion', 'review'].map(role => ({ role, model: 'sample-model', provider: 'test_provider', effort: 'medium', enabled: true })),
    calls: { companion: 5, review: 4 }, qualification: 'controlled', audience: 'Named customers only',
    runs_left: 2, capacity: 0, model_funds: 90000000, fee_funds: 180000,
    global_limit: 100000000, owner_limit: 100000000, task_limit: 42595920, role_limit: 23664400,
    maximum: 100000000, task: 42595920, gross: 42685920, fee_room: 180000, booking_fee: 90000, unassigned: 100000000,
    approved: 0, committed: 0, remaining: 0, can_manage: true, until: '2026-12-31T10:00:00Z', expires: '2026-12-31T10:00:00Z',
    history: [], pending: 0, uncertain: 0, held: 0, metered: null, reconciled: 0,
  };
  await open(page, baseURL, route => {
    const req = route.request();
    if (!req.url().endsWith('/budget')) return route.fulfill({ json: { decisions: [], tables: {} } });
    if (req.method() === 'GET') return route.fulfill({ json: budget });
    received.push(req.postDataJSON());
    if (received.length === 1) return route.fulfill({ status: 409, json: {} });
    budget.approved = req.postDataJSON().amount_micros;
    budget.remaining = budget.approved;
    budget.state = 'Active';
    budget.can_manage = false;
    return route.fulfill({ json: { revision: 1 } });
  });
  await page.locator('#ptc-modules').getByRole('button', { name: 'Operations', exact: true }).click();
  await page.getByRole('button', { name: 'Budget authority' }).click();
  const panel = page.locator('#ptc-content');
  await expect(panel).toContainText('Awaiting approval');
  await expect(panel).toContainText('Unverified');
  await expect(panel).toContainText('2 investigations left');
  await expect(panel).toContainText('USD 0.00');
  const edit = page.getByLabel('Total budget in USD');
  // A historical start count and a missing whole-case estimate cannot
  // determine whether the next actual metered operation will fit.
  Object.assign(budget, { runs_left: 0, capacity: null, gross: null, booking_fee: null, model_funds: 5000000 });
  await edit.fill('42.685920');
  const review = page.getByRole('button', { name: 'Review budget' });
  await review.click();
  await expect(panel).toContainText('Authorize USD 42.68592 in DEV?');
  await expect(panel).toContainText('Protected broker: Resolved locally');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  expect(received).toHaveLength(0);
  await review.click();
  await page.getByRole('button', { name: 'Approve standing budget' }).click();
  await page.getByRole('button', { name: 'Refresh budget' }).click();
  await expect(panel).not.toContainText('Model allocation');
  await expect(panel).not.toContainText('Hold per investigation');
  await expect(panel).toContainText('Each operation needs enough room');
  await expect(panel).not.toContainText('investigations left');
  await expect(panel).not.toContainText('Funding unverified');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel.getByText(/Each operation needs/)).toBeVisible();
  expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBeTruthy();
  await edit.fill('42.685920');
  await review.click();
  await expect(panel).not.toContainText('does not resolve every obstacle');
  await page.getByRole('button', { name: 'Approve standing budget' }).click();
  await expect(edit).toHaveCount(0);
  await expect(panel).toContainText('Read only');
  expect(received).toEqual(Array(2).fill({ action: 'approve', amount_micros: 42685920, until: budget.expires, expected: budget.expected }));
});
