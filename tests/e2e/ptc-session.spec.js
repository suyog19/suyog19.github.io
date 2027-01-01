const { test, expect } = require('@playwright/test');

// Keep OTP, IAM and product calls inside the test. Exercise the site's real
// session helper, login, Learning summary, navigation and logout in one tab.
async function platform(page) {
  const state = { status: 200, active: true };
  const user = { userId: 'fixture', roles: ['USER'], status: 'ACTIVE' };
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === '127.0.0.1') return route.continue();
    if (url.hostname !== 'api-dev.suyogjoshi.com') return route.fulfill({ status: 204 });

    const path = url.pathname;
    const bearer = request.headers().authorization;
    expect(request.url()).not.toContain('synthetic-session');
    if (path === '/auth/otp/verify') {
      return route.fulfill({ json: { accessToken: 'synthetic-session', user } });
    }
    if (['/auth/register', '/auth/otp/request'].includes(path)) return route.fulfill({ json: {} });
    expect(bearer).toBe('Bearer synthetic-session');
    if (!state.active) return route.fulfill({ status: 401, json: {} });
    if (path === '/auth/logout') {
      state.active = false;
      return route.fulfill({ json: {} });
    }
    if (path === '/me') return route.fulfill({ json: { user } });
    if (path === '/me/learning-summary') return route.fulfill({ json: { applications: [] } });
    if (path === '/ptc/catalogue') return route.fulfill({ json: { choices: state.choices || [] } });
    if (path === '/ptc/investigations') {
      return route.fulfill({ json: { investigations: state.history || [] } });
    }
    if (path.startsWith('/ptc/investigations/')) {
      const id = path.split('/').at(-1);
      const row = state.history.find(item => item.investigation_id === id);
      return row ? route.fulfill({ json: state.details?.[id] || row }) : route.fulfill({ status: 404, json: {} });
    }
    expect(path).toBe('/ptc/session');
    return route.fulfill({ status: state.status, json: state.status === 200 ? { access: 'customer' } : {} });
  });
  return state;
}

async function login(page) {
  await page.locator('#learner-email').fill('fixture@example.invalid');
  await page.locator('#learner-email-form button[type=submit]').click();
  await page.locator('#learner-otp').fill('000000');
  await page.locator('#learner-otp-form button[type=submit]').click();
}

for (const width of [390, 1440]) {
  test('Shared sign-in and logout at ' + width, async ({ page }) => {
    const state = await platform(page);
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/ptc/app/');
    await page.locator('#learner-email').waitFor();
    await page.evaluate(() => sessionStorage.setItem('sj_admin_access_token', 'separate-admin'));
    await login(page);
    await expect(page.locator('#ptc-status')).toContainText('You have access');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByText('My Learning', { exact: true }).click();
    await expect(page.locator('#learner-shell')).toBeVisible();
    await page.locator('.learner-account summary').press('Enter');
    await page.locator('#ptc-entry').press('Enter');
    await expect(page.locator('#ptc-status')).toContainText('You have access');
    await page.locator('#ptc-logout').press('Enter');
    await expect(page).toHaveURL(/\/learn\/$/);
    expect(state.active).toBe(false);
    expect(await page.evaluate(() => sessionStorage.getItem('sj_admin_access_token'))).toBe('separate-admin');
    await page.goto('/my-learning/');
    await expect(page.locator('#learner-email')).toBeVisible();
  });
}

test('Learning login survives product denial and outage; Learning logout removes PTC access', async ({ page }) => {
  const state = await platform(page);
  await page.goto('/my-learning/');
  await login(page);
  await expect(page.locator('#learner-shell')).toBeVisible();
  state.status = 403;
  await page.locator('.learner-account summary').click();
  await page.locator('#ptc-entry').click();
  await expect(page.locator('#ptc-status')).toContainText('does not have access');
  for (const status of [503, 401, 502]) {
    state.status = status;
    await page.reload();
    await expect(page.locator('#ptc-retry')).toBeVisible();
  }
  state.status = 200;
  await page.locator('#ptc-retry').click();
  await expect(page.locator('#ptc-status')).toContainText('You have access');
  await page.locator('a[href="../../my-learning/"]').click();
  await expect(page.locator('#learner-shell')).toBeVisible();
  await page.locator('.learner-account summary').click();
  await page.locator('#learner-logout').click();
  await expect(page).toHaveURL(/\/learn\/$/);
  expect(state.active).toBe(false);
  await page.goBack();
  await expect(page.locator('#learner-email')).toBeVisible();
});

test('Revocation with a cached learner token returns to the original sign-in', async ({ page }) => {
  const state = await platform(page);
  await page.goto('/ptc/app/');
  await login(page);
  await expect(page.locator('#ptc-status')).toContainText('You have access');
  state.active = false;
  await page.reload();
  await expect(page.locator('#learner-email')).toBeVisible();
  expect(await page.evaluate(() => window.sjLearnerAuth.token())).toBe('');
});

test('A history-restored Learning view revalidates after logout', async ({ page }) => {
  await platform(page);
  await page.goto('/my-learning/');
  await login(page);
  await expect(page.locator('#learner-shell')).toBeVisible();
  await page.evaluate(async () => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    await window.sjLearnerAuth.logout();
  });
  await expect(page.locator('#learner-shell')).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('#learner-email')).toBeVisible();
});

test('PTC without a session offers the existing login even when an admin is signed in', async ({ page }) => {
  await platform(page);
  await page.addInitScript(() => sessionStorage.setItem('sj_admin_access_token', 'separate-admin'));
  await page.goto('/ptc/app/');
  await expect(page.locator('#learner-email')).toBeVisible();
});

for (const width of [375, 1440]) {
  test('Submit a lifecycle question without choosing a version at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const state = await platform(page);
    state.choices = [{ id: 'python', name: 'Python', version: '3.12', implementation: 'CPython' }];
    await page.goto('/ptc/app/');
    await login(page);
    await expect(page.locator('#choice')).toHaveValue('open');
    const question = 'When does Apache Flink 1.20 maintenance end?';
    await page.fill('#expression', question);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator('#scope')).toContainText('Name the technology');
    const attempts = [];
    await page.route('**/ptc/investigations', route => {
      if (route.request().method() !== 'POST') return route.fallback();
      attempts.push(route.request().postDataJSON());
      return route.fulfill({ status: 503, json: {} });
    });
    await page.click('#save');
    await expect(page.locator('#save')).toBeEnabled();
    expect(attempts[0]).toMatchObject({ expression: question, technology_id: '', version: '' });
    expect(attempts[0]).not.toHaveProperty('catalogue_revision');

    await page.click('#save');
    await expect.poll(() => attempts.length).toBe(2);
    expect(attempts[1]).toEqual(attempts[0]);
  });

  test('Ask without a working catalogue at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await platform(page);
    await page.route('**/ptc/catalogue', route => route.fulfill({ status: 503, json: {} }));
    await page.goto('/ptc/app/');
    await login(page);
    await expect(page.locator('#choice')).toHaveValue('open');
    await expect(page.locator('#reload')).toBeVisible();
    await page.fill('#expression', 'Is Node.js still supported?');
    await expect(page.locator('#save')).toBeEnabled();
    await page.route('**/ptc/catalogue', route => route.fulfill({ json: { choices: [], catalogue_revision: 22 } }));
    await page.click('#reload');
    await expect(page.locator('#expression')).toHaveValue('Is Node.js still supported?');
    await expect(page.locator('#save')).toBeEnabled();

  });
}

test('Today keeps the draft version across catalogue changes and detail navigation', async ({ page }) => {
  const state = await platform(page);
  const first = { id: 'python', name: 'Python', version: '3.12', implementation: 'CPython' };
  const second = { ...first, version: '3.13' };
  state.choices = [first, second];
  state.history = [{
    investigation_id: 'previous', technology: 'Python', version: '3.12', relationships: [],
    created_at: '2026-12-29T00:00:00Z', expression: 'Earlier request', catalogue_revision: 1,
  }];
  await page.goto('/ptc/app/');
  await login(page);
  const choice = page.locator('#choice');
  await choice.selectOption({ index: 2 });
  await page.locator('#expression').fill('Check my upgrade');

  async function revisit(choices) {
    await page.locator('#history a').click();
    await expect(page.locator('#detail')).toBeVisible();
    state.choices = choices;
    const loaded = page.waitForResponse('**/ptc/catalogue');
    await page.getByText('Back to Today').click();
    await loaded;
    await expect(choice.locator('option')).toHaveCount(choices.length + 1);
    await expect(page.locator('#expression')).toHaveValue('Check my upgrade');
  }

  await revisit([second, first]);
  await expect(choice.locator('option:checked')).toContainText('3.13');
  await revisit([first]);
  await expect(page.locator('#scope')).toContainText('Choose');
  await expect(page.locator('#save')).toBeDisabled();
  await choice.selectOption('0');
  await expect(page.locator('#save')).toBeEnabled();
});


for (const width of [390, 1440]) {
  test('Confirmed scope resumes only by explicit command at ' + width, async ({ page }) => {
    const state = await platform(page);
    state.choices = [{ id: 'python', name: 'Python', version: '3.12', implementation: 'CPython' }];
    const saved = {
      investigation_id: 'previous', technology: 'Python', version: '3.12', relationships: [],
      created_at: '2026-12-29T00:00:00Z', expression: 'Earlier request', catalogue_revision: 1,
      status: 'confirmed', scope: 'previous-scope', coverage: 'Lifecycle only',
      turns: [{turn:'original',confirmed:true,needs:[],subjects:[],relationships:[],
        facts:[],preferences:[],unknowns:[],exclusions:[]}],
    };
    state.history = [saved];
    let posts = 0;
    await page.route('**/ptc/investigations', route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const data = route.request().postDataJSON();
      expect(data).toEqual({ action:'confirm', investigation_id:'previous',
        operation:expect.stringMatching(/^resume-/), parent:'original', scope:'previous-scope' });
      posts++;
      saved.status = 'plan_adopted';
      return route.fulfill({json:saved});
    });
    await page.setViewportSize({width,height:850});
    await page.goto('/ptc/app/');
    await login(page);
    await page.locator('#history a').click();
    const resume = page.getByRole('button',{name:'Continue planning'});
    await expect(resume).toBeVisible();
    await expect(page.getByRole('button',{name:'Confirm requirement and scope'})).toHaveCount(0);
    expect(posts).toBe(0);
    const edits = page.getByRole('textbox', { name: 'Refine your request' });
    await edits.fill('A pending edit');
    await resume.click();
    await expect(edits).toBeFocused();
    await expect(page.getByRole('button', { name: 'Update requirement' })).toBeVisible();
    expect(posts).toBe(0);
    await edits.fill('');
    await resume.click();
    await expect(page.locator('#detail')).toContainText('Plan prepared');
    await expect(resume).toHaveCount(0);
    await page.reload();
    await expect(page.locator('#detail')).toContainText('Plan prepared');
    expect(posts).toBe(1);
  });
}

for (const width of [390, 1440]) {
  test('Research progress survives refresh without revealing private evidence at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const state = await platform(page);
    const row = {
      investigation_id: 'previous', technology: 'Python', version: '3.12', relationships: [],
      created_at: '2026-12-29T00:00:00Z', expression: 'Earlier request', catalogue_revision: 1,
      status: 'plan_adopted', research: 'investigating', findings: 'private-canary',
    };
    state.history = [row];
    await page.goto('/ptc/app/');
    await login(page);
    await page.locator('#history a').click();
    const detail = page.locator('#detail');
    await expect(detail).toContainText('Research is in progress');
    row.research = 'assessing';
    await expect(detail).toContainText('Checking the findings');
    row.research = 'partial';
    await expect(detail).toContainText('Open questions remain');
    await page.reload();
    await expect(detail).toContainText('Open questions remain');
    await expect(page.locator('body')).not.toContainText('private-canary');
    await expect(page.locator('body')).not.toContainText('Research complete');
  });
}

function savedOutcome() {
  return {
    availability: 'available', coverage: 'partial', checked_at: '2026-01-01T00:00:00Z',
    answer: null, assumptions: [], risks: [], alternatives: [], checks: [], exclusions: [], clarification: [], history: [], revision: 3,
    edition: 'fixture', reaction: null, questions: [
      { objective: ['Is the distributor covered?'], coverage: 'partial', claims: [0], gaps: ['Distributor policy'] },
    ],
    findings: { 0: { statement: 'Support depends on packaging.', kind: 'fact', qualifications: ['Upstream only.'],
      supporting: [0], opposing: [1], premises: [] } },
    citations: {
      0: { title: 'Lifecycle policy', url: 'https://example.org/lifecycle', observed_at: '2026-01-01T00:00:00Z', limitations: [] },
      1: { title: '<img src=x onerror=alert(1)>', url: 'javascript:alert(1)', observed_at: '2025-02-01T00:00:00Z', limitations: [] },
    },
  };
}

for (const width of [390, 1440]) {
  test('Reading a saved outcome with keyboard and source rights at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const state = await platform(page);
    const row = {
      investigation_id: 'previous', technology: 'Example', version: '2', relationships: [],
      created_at: '2026-12-29T00:00:00Z', expression: 'Should we upgrade?', catalogue_revision: 1,
      status: 'plan_adopted', research: 'partial', outcome: savedOutcome(),
    };
    state.history = [row];
    const posts = [];
    await page.route('**/ptc/investigations', route => {
      if (route.request().method() === 'GET') return route.fallback();
      const command = route.request().postDataJSON();
      expect(command.action).toBe('feedback');
      posts.push(command);
      row.outcome.reaction = command.reaction;
      return route.fulfill({ json: row });
    });
    await page.goto('/ptc/app/');
    await login(page);
    await page.locator('#history a').click();
    const panel = page.locator('.outcome');
    await expect(panel).toContainText('parts of your question remain open');
    await expect(panel).toContainText('Upstream only.');
    const details = panel.locator('.finding summary').first();
    await details.focus();
    await page.keyboard.press('Enter');
    await expect(panel.getByText('Counterevidence', { exact:true })).toBeVisible();
    await expect(panel.locator('img')).toHaveCount(0);
    await expect(panel.locator('a')).toHaveCount(1);
    await expect(panel.locator('a')).toHaveAttribute('href', 'https://example.org/lifecycle');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await panel.getByText('When was each source checked?').click();
    await expect(panel.locator('time')).toHaveText(['2025-02-01 00:00', '2026-01-01 00:00']);
    await expect(panel.locator('td')).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(posts).toHaveLength(0);
    await panel.getByRole('button', { name: 'Yes', exact: true }).click();
    await expect(panel).toContainText('Feedback saved');
    await panel.getByRole('button', { name: 'Undo' }).click();
    await expect(panel).toContainText('Feedback removed');
    expect(posts.map(x => x.reaction)).toEqual(['helpful', null]);

    // Reload the same workspace with an old edition and a concise, complete answer.
    row.outcome.coverage = 'full';
    row.outcome.answer = 'It depends on the installed distribution.';
    row.outcome.risks = ['A vendor may use a different calendar.'];
    row.earlier_outcomes = [{ expression: 'Prior release', outcome: savedOutcome() }];
    await page.reload();
    const primary = page.locator('#record > .outcome');
    await expect(primary).toContainText(row.outcome.answer);
    await expect(primary).toContainText(row.outcome.risks[0]);
    const prior = page.locator('summary').filter({hasText: 'Previous scope:'});
    await prior.click();
    const oldPanel = page.locator('details > .outcome');
    await expect(oldPanel).toContainText('Upstream only.');
    await expect(oldPanel.getByText('Did this help?')).toHaveCount(0);
    await expect(primary.locator('#current-finding-0')).toHaveCount(1);
    await primary.getByText('How can I check a finding?').click();
    expect(posts).toHaveLength(2);
    delete row.earlier_outcomes;
    row.outcome = savedOutcome();
    row.outcome.coverage = 'unresolved';
    row.outcome.findings = {};
    row.outcome.citations = {};
    row.outcome.questions[0].coverage = 'unresolved';
    row.outcome.questions[0].claims = [];
    row.outcome.risks = [];
    await page.reload();
    await expect(panel).toContainText('Unresolved');
    await expect(panel.locator('.finding')).toHaveCount(0);
    const gaps = panel.getByText('What still needs checking (1)');
    await expect(panel.getByText('Distributor policy')).toBeVisible();
    await gaps.click();
    await expect(panel.getByText('Distributor policy')).toBeHidden();
    await gaps.click();
    await expect(panel).toContainText('Distributor policy');
    row.outcome = { availability: 'withheld' };
    await page.reload();
    await expect(panel).toContainText('cannot currently be displayed');
    await expect(page.locator('body')).not.toContainText('Upstream only.');
    row.outcome = savedOutcome();
    row.outcome.findings[0].kind = 'script';
    await page.reload();
    await expect(page.locator('#record')).toContainText('Could not display this edition');
    expect(posts).toHaveLength(2);
  });
}

for (const width of [320, 390, 768, 1440]) {
  test('Today opens the selected decision in one action at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const state = await platform(page);
    state.choices = [{ id: 'python', name: 'Python', version: '3.12', implementation: 'CPython' }];
    state.history = [
      ['progress', 'investigating', 'Which tools can read our existing project files?'],
      ['open', 'partial', 'Should we start planning an upgrade for security support?'],
      ['complete', 'full', 'When does upstream maintenance end?'],
      ['paused', 'clarification', 'Does this apply to the package we installed?'],
      ['missing', 'unavailable', 'Can we still check the saved advisory?'],
    ].map(([investigation_id, research, expression], index) => ({
      investigation_id, research, expression, status: 'plan_adopted', relationships: [],
      technology: 'Python', version: '3.12', catalogue_revision: 1,
      created_at: '2026-12-2' + (9 - index) + 'T00:00:00Z',
    }));
    const partial = savedOutcome();
    partial.checks = ['The evidence does not yet support a conclusion covering the entire request.'];
    partial.clarification = ['Which distribution do you use?'];
    const complete = savedOutcome();
    complete.coverage = 'full';
    complete.answer = 'Upstream maintenance ends in October 2028 for the release you selected.';
    complete.assumptions = ['You use the upstream release.'];
    complete.questions[0] = { objective: ['When does upstream maintenance end?'], coverage: 'supported', gaps: [], claims: [0] };
    complete.findings[0].statement = 'The upstream calendar lists October 2028.';
    state.details = {
      open: { ...state.history[1], outcome: partial },
      complete: {
        ...state.history[2], outcome: complete, coverage: 'Lifecycle only',
        turns: [{ turn: 'original', confirmed: true, needs: [], subjects: [], relationships: [],
          facts: [], preferences: [], unknowns: [], exclusions: [] }],
      },
    };
    await page.goto('/ptc/app/');
    await login(page);
    const links = page.locator('#history a');
    await expect(links).toHaveCount(5);
    const target = links.filter({ hasText: 'Should we start' });
    const panel = page.locator('#record > .outcome');
    const capture = async name => {
      if (process.env.PTC_CAPTURES) {
        await page.screenshot({ path: process.env.PTC_CAPTURES + '/' + width + '-' + name + '.png' });
      }
    };
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await capture('today');
    await fits();
    await expect(target).toBeInViewport();
    await expect(links.nth(0)).toContainText('in progress');
    await expect(target).toContainText('Open questions remain');
    await expect(links.nth(2)).toContainText('Research complete');
    await expect(links.nth(3)).toContainText('needs clarification');
    await expect(links.nth(4)).toContainText('could not be verified');
    await target.press('Enter');
    await expect(page).toHaveURL(/#investigation\/open$/);
    await expect(panel).toContainText(partial.checks[0]);
    await expect(panel.getByRole('heading', { name: 'What remains unanswered' })).toBeVisible();
    await expect(panel.getByText(partial.clarification[0])).toBeVisible();
    await expect(panel.locator('.topic')).toBeVisible();
    await expect(panel.getByText('Distributor policy')).toBeVisible();
    await expect(panel).toContainText('Upstream only.');
    const order = await panel.locator('h4, .finding, .topic').allTextContents();
    expect(order.indexOf('What remains unanswered')).toBeGreaterThanOrEqual(0);
    const finding = order.findIndex(text => text.includes(partial.findings[0].statement));
    expect(finding).toBeGreaterThan(order.indexOf('What remains unanswered'));
    expect(finding).toBeLessThan(order.findIndex(text => text.includes('Distributor policy')));
    await capture('partial');
    await fits();
    await panel.getByText('Sources and dates', { exact: true }).click();
    await expect(panel.locator('a')).toHaveAttribute('href', 'https://example.org/lifecycle');
    await expect(panel.getByText('Counterevidence', { exact: true })).toBeVisible();
    await panel.locator('.finding').scrollIntoViewIfNeeded();
    await capture('evidence');
    await fits();
    await page.reload();
    await expect(panel).toContainText(partial.checks[0]);
    await page.getByText('Back to Today').click();
    await expect(page.locator('#history-title')).toBeFocused();
    const filter = page.getByLabel('Show investigations');
    await filter.selectOption({ label: 'Needs attention' });
    await expect(page.locator('#history a:visible')).toHaveText([/Does this apply/]);
    await filter.selectOption({ label: 'Unavailable research' });
    await expect(page.locator('#history a:visible')).toHaveText([/could not be verified/]);
    await filter.selectOption({ label: 'Partial research' });
    await expect(page.locator('#history a:visible')).toHaveText([/Open questions remain/]);
    await filter.selectOption({ label: 'In progress' });
    await expect(page.locator('#history a:visible')).toHaveText([/Which tools/]);
    await page.locator('#history a:visible').focus();
    state.history[0].research = 'full';
    await expect(page.locator('#no-matches')).toBeVisible();
    await expect(filter).toBeFocused();
    await filter.selectOption({ label: 'Complete research' });
    await expect(page.locator('#history a:visible')).toHaveCount(2);
    await page.locator('#history a:visible').filter({ hasText: complete.questions[0].objective[0] }).click();
    await expect(panel.getByText(complete.answer)).toBeVisible();
    await expect(panel.getByText(complete.assumptions[0])).toBeVisible();
    const formatted = '**October 2028** is projected.\n\nSee [the calendar](https://example.org/schedule).';
    state.details.complete.outcome.answer = formatted;
    await page.reload();
    await expect(panel.locator('p').getByText('October 2028 is projected.', { exact: true })).toBeVisible();
    await expect(panel.getByText('See the calendar.', { exact: true })).toBeVisible();
    await expect(panel.locator('a[href="https://example.org/schedule"]')).toHaveCount(0);
    await capture('full');
    state.details.complete.outcome = {
      ...savedOutcome(), answer: 'If you use upstream packages, check their calendar before deciding.',
      risks: ['Vendor schedules can differ.'],
      checks: ['Check whether the installed build receives security fixes.'],
    };
    await page.reload();
    await expect(panel.getByText(state.details.complete.outcome.answer)).toBeVisible();
    await expect(panel.getByText('Vendor schedules can differ.')).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'What remains unanswered' })).toBeVisible();
    await expect(panel.locator('li').filter({ hasText: state.details.complete.outcome.checks[0] })).toBeVisible();
    await expect(page.locator('#record > [role=status]')).toContainText('Open questions remain');
    await capture('conditional');
    await fits();
    state.details.complete.outcome = { availability: 'withheld' };
    await page.reload();
    await expect(panel).toContainText('cannot currently be displayed');
    await expect(page.locator('body')).not.toContainText(complete.answer);
    await expect(panel).not.toContainText('October 2028 is projected.');
    await expect(page.getByRole('button', { name: 'Refine this request' })).toBeVisible();
    await expect(page.locator('#record')).not.toContainText('Open Sources and dates');
    await capture('withheld');
    await page.getByText('Back to Today').click();
    await page.getByRole('button', { name: 'New request' }).click();
    await expect(page.locator('#intake h2')).toBeFocused();
  });
}
