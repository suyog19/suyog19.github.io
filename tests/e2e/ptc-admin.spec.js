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
      revision: update ? 4 : 3, reasons: ['maintenance'],
      settings: { resources: { plan_correction_attempts: 3 }, tariff: { input: 4 }, companion_dispatch: Boolean(update) },
    } });
  });
  await page.getByRole('button', { name: 'Policies', exact: true }).click();
  const toggle = page.locator('input[name="companion_dispatch"]');
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(() => update?.value.companion_dispatch).toBe(true);
  expect(update.expected).toBe(3);
  expect(update.value).not.toHaveProperty('development');
  expect(update.value.resources).toEqual({ plan_correction_attempts: 3 });
  expect(update.value.tariff).toEqual({ input: 4 });
  await expect(page.getByText('Current development settings')).toHaveCount(0);
  await expect(toggle).toBeChecked();
});

test('Operations shows provider costs and unresolved sends without a wallet', async ({ page, baseURL }) => {
  await open(page, baseURL, route => {
    if (!route.request().url().endsWith('/operations/costs')) return route.fulfill({json:{decisions:[],tables:{}}});
    return route.fulfill({ json: {
      summary: { environment: 'DEV', known_operating_cost_micros: 13936240, pending_operations: 1, unknown_cost_operations: 1 },
      note: 'Invoices supersede provider charges and calculated amounts.',
      tables: { receipts: [
        { operation: 'recorded-effect', role: 'research', cost_micros: 11919800, cost_basis: 'usage at recorded tariff' },
        { operation: 'review-effect', role: 'review', cost_micros: 1855415, cost_basis: 'usage at recorded tariff' },
        { operation: 'companion-effect', role: 'companion', cost_micros: 161025, cost_basis: 'usage at recorded tariff' },
        { operation: 'unresolved-send', role: 'companion', cost_micros: null, cost_basis: 'pending' }
      ] }
    }});
  });
  await page.locator('#ptc-modules').getByRole('button', { name: 'Operations', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Budget authority' })).toHaveCount(0);
  await page.getByRole('button', {name:'Usage and Costs'}).click();
  const panel = page.locator('#ptc-content');
  await expect(panel).toContainText('recorded-effect');
  await expect(panel).toContainText('unresolved-send');
  await expect(panel).toContainText('pending');
  await expect(page.getByLabel('Total budget in USD')).toHaveCount(0);
  await expect(panel).toContainText('USD 13.936240');
  await expect(panel.getByRole('row').filter({ hasText: 'recorded-effect' })).toContainText('USD 11.919800');
  await expect(panel.getByRole('row').filter({ hasText: 'unresolved-send' })).toContainText('Unavailable');
  await expect(panel.getByRole('columnheader', { name: 'Cost', exact: true })).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: /reservation|hold|balance/i })).toHaveCount(0);
  await panel.evaluate(node => node.scrollIntoView({ block: 'center' }));
  await panel.screenshot({ path: test.info().outputPath('cost-evidence.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByRole('button', { name: 'Filter', exact: true }).click();
  await expect(panel.getByRole('region', { name: 'Receipts' })).toHaveAttribute('tabindex', '0');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('Intelligence separates DEV readiness, qualification and stop state', async ({ page, baseURL }) => {
  await open(page, baseURL, route => {
    expect(route.request().method()).toBe('GET');
    if (route.request().url().endsWith('/access')) return route.fulfill({ json: { decisions: [] } });
    const routeSettings = { model: 'local-test', effort: 'medium' };
    return route.fulfill({ json: {
      revision: 3, reasons: ['maintenance'], choices: {}, routes: {},
      settings: { companion: routeSettings, review: routeSettings, research: routeSettings },
      intelligence_status: { stage: 'DEV', roles: {
        'companion.companion': { qualified: false, enabled: true, reason: 'available' },
        'research.review': { qualified: true, enabled: true, reason: 'emergency_stop' },
      } },
    } });
  });
  await page.getByRole('button', { name: 'Intelligence Configuration', exact: true }).click();
  const form = page.locator('#ptc-content form');
  await expect(form).toContainText('DEV readiness at last read');
  await expect(form).toContainText('Companion / Unqualified / Configured on / Ready for a permitted request');
  await expect(form).toContainText('Research review / Qualified / Configured on / Emergency stop active');
});

test('Supplier keys stay write-only and go to the selected provider', async ({ page, baseURL }) => {
  const sent = [];
  const fake = 'fake-secret-in-browser-test';
  await open(page, baseURL, async route => {
    const req = route.request();
    if (!req.url().endsWith('/credentials')) return route.fulfill({ json: { decisions: [] } });
    if (req.method() === 'POST') sent.push(req.postDataJSON());
    return route.fulfill({ json: { providers: {
      openai_responses: { bound: true, revision: 'r1', account_available: true },
      exa: { bound: sent.length > 0, revision: sent.length ? 'r2' : null, account_available: true },
    } } });
  });
  await page.getByRole('button', { name: 'API keys', exact: true }).click();
  for (const w of [375, 1440]) {
    await page.setViewportSize({ width: w, height: 880 });
    await expect(page.getByLabel('Exa API key')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.getByLabel('OpenAI API key')).toBeVisible();
  }
  for (const name of ['OpenAI', 'Exa']) {
    const field = page.getByLabel(name + ' API key');
    await expect(field).toHaveAttribute('type', 'password');
    await expect(field).toHaveValue('');
    await field.fill(fake);
    await page.getByRole('button', { name: new RegExp(name + ' key$') }).click();
    await expect(page.locator('#ptc-status')).toContainText('Saved.');
    await expect(page.getByLabel(name + ' API key')).toHaveValue('');
    expect(await page.content()).not.toContain(fake);
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(fake);
  }
  expect(sent).toEqual([
    { provider: 'openai_responses', expected: 'r1', key: fake },
    { provider: 'exa', expected: 'r2', key: fake },
  ]);
});
