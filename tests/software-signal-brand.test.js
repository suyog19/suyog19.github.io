const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicPages = [
  'index.html',
  'writing/index.html',
  'newsletter/index.html',
  'website-services/index.html',
  'writing/how-modern-llm-systems-really-work/index.html',
];

test('shared headers expose one text identity linking to the site root with working icons', () => {
  for (const page of publicPages) {
    const html = fs.readFileSync(page, 'utf8');
    const links = html.match(/<a [^>]*class="brand-lockup"[^>]*>[\s\S]*?<\/a>/g) || [];
    assert.equal(links.length, 1, page);
    const [link] = links;
    assert.equal(path.resolve(path.dirname(page), link.match(/href="([^"]+)"/)[1]), process.cwd(), page);
    assert.match(link, /class="brand-mark" aria-hidden="true">SS<\/span>/);
    assert.match(link, /class="brand-primary">Software Signal<\/span>/);
    assert.match(link, /class="brand-founder">by Suyog Joshi<\/span>/);
    for (const icon of ['favicon.svg', 'favicon.ico']) {
      const href = path.relative(path.dirname(page), icon).split(path.sep).join('/');
      assert.ok(html.match(/<link rel="icon"[^>]*>/g).some(tag => tag.includes(`href="${href}"`)), page);
      assert.ok(fs.statSync(icon).size > 0, icon);
    }
  }
});

test('newsletter uses a text summary with matching Open Graph and Twitter metadata', () => {
  const html = fs.readFileSync('newsletter/index.html', 'utf8');
  assert.match(html, /<meta name="twitter:card" content="summary"/);
  for (const key of ['title', 'description']) {
    const value = html.match(new RegExp('<meta property="og:' + key + '" content="([^"]+)"'))[1];
    assert.ok(html.includes('<meta name="twitter:' + key + '" content="' + value + '"'));
  }
  assert.doesNotMatch(html, /(?:og|twitter):image/);
});

const previews = {
  'index.html': 'assets/social-previews/home.png',
  'writing/ai-governance-without-bureaucracy/index.html': 'writing/ai-governance-without-bureaucracy/cover.png',
};

test('home and article cards reference their own artwork on both platforms', () => {
  for (const [page, asset] of Object.entries(previews)) {
    const html = fs.readFileSync(page, 'utf8');
    const url = 'https://suyogjoshi.com/' + asset;
    assert.ok(html.includes('<meta property="og:image" content="' + url + '"'), page);
    assert.ok(html.includes('<meta name="twitter:image" content="' + url + '"'), page);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image"/, page);
    assert.ok(fs.statSync(asset).size > 0, asset);
    assert.doesNotMatch(html, /assets\/brand\//);
  }
});

test('the Home preview declares the actual 1200 by 630 PNG dimensions', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const data = fs.readFileSync(previews['index.html']);
  assert.equal(data.subarray(1, 4).toString('ascii'), 'PNG');
  assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], [1200, 630]);
  assert.match(html, /<meta property="og:image:width" content="1200"/);
  assert.match(html, /<meta property="og:image:height" content="630"/);
});
