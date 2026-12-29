const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function auth(hostname, fetchImpl = async () => { throw new Error('unexpected fetch'); }) {
  const storage = new Map();
  const context = {
    Error, Set, URL, URLSearchParams, fetch: fetchImpl,
    sessionStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    window: { location: { hostname, origin: 'https://' + hostname } },
  };
  vm.runInNewContext(fs.readFileSync('js/learner-auth.js', 'utf8'), context);
  return context.window.sjLearnerAuth;
}

test('learner auth routes only exact development and production hosts', () => {
  assert.equal(auth('dev.suyogjoshi.com').apiBaseUrl(), 'https://api-dev.suyogjoshi.com');
  assert.equal(auth('preview.suyogjoshi-dev.pages.dev').apiBaseUrl(), 'https://api-dev.suyogjoshi.com');
  assert.equal(auth('suyogjoshi.com').apiBaseUrl(), 'https://api.suyogjoshi.com');
  assert.equal(auth('www.suyogjoshi.com').apiBaseUrl(), 'https://api.suyogjoshi.com');
  assert.equal(auth('untrusted.example').apiBaseUrl(), '');
});

test('unknown learner host fails before fetch', async () => {
  let calls = 0;
  const client = auth('untrusted.example', async () => { calls += 1; });
  await assert.rejects(client.request('/me', { method: 'GET' }), /UNTRUSTED_HOST/);
  assert.equal(calls, 0);
});

test('protected return destinations are exact, bounded, and preserve safe task identifiers', () => {
  const client = auth('suyogjoshi.com');
  assert.equal(client.safeDestination('/my-learning/balance/?enrolmentId=enr_one'), '/my-learning/balance/?enrolmentId=enr_one');
  assert.equal(client.safeDestination('/my-learning/course_one/'), '/my-learning/course_one/');
  assert.equal(client.safeDestination('/my-learning/../admin/'), '/my-learning/');
  assert.equal(client.safeDestination('https://evil.example/my-learning/'), '/my-learning/');
});

test('PTC sign-in returns to the exact Dev route without carrying query or fragment', () => {
  const client = auth('localhost');
  assert.equal(client.safeDestination('/ptc/app/?next=elsewhere#other'), '/ptc/app/');
  assert.equal(client.safeDestination('https://evil.example/ptc/app/'), '/my-learning/');
  assert.equal(client.safeDestination('/ptc/app/other/'), '/my-learning/');
  assert.equal(auth('suyogjoshi.com').safeDestination('/ptc/app/'), '/my-learning/');
});

test('A pending profile response cannot repopulate customer storage after logout', async () => {
  let finish;
  const client = auth('localhost', () => new Promise(resolve => { finish = resolve; }));
  client.saveSession('first', { userId: 'learner' });
  const pending = client.restore();
  client.clearSession();
  finish({ ok: true, json: async () => ({ user: { userId: 'learner' } }) });
  assert.equal(await pending, null);
  assert.equal(client.readUser(), null);
});
