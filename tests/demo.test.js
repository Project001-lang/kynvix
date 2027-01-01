'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../src/app');

test('preview mode: visitors can look at the demo shop but change nothing', async () => {
  const made = createApp({ demo: true, dbPath: require('path').join(require('os').tmpdir(), `kx-demo-${process.pid}-${Date.now()}`, 'k.db'), contactEmail: 'hello@example.com' });
  await made.ready;
  const server = made.app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const home = await (await fetch(`${base}/`)).text();
    assert.match(home, /Open live demo/);
    assert.match(home, /mailto:hello@example\.com/);
    assert.match(await (await fetch(`${base}/shop/ada-bags`)).text(), /Red leather bag/);

    const enter = await fetch(`${base}/demo`, { redirect: 'manual' });
    assert.equal(enter.status, 302);
    const cookie = enter.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const get = async (url) => (await fetch(base + url, { headers: { cookie } })).json();
    assert.equal((await get('/api/products')).total, 3);
    const inbox = await get('/api/inbox');
    assert.equal(inbox.items.length, 8);
    assert.equal(inbox.connected, true);
    assert.equal((await fetch(`${base}/api/admin/users`, { headers: { cookie } })).status, 403);

    for (const [method, url] of [['POST', '/api/auth/signup'], ['POST', '/api/products'], ['PUT', '/api/settings/shop'], ['DELETE', '/api/products/1'], ['POST', '/api/inbox/reply'], ['POST', '/webhooks/whatsapp']]) {
      const r = await fetch(base + url, { method, headers: { cookie } });
      assert.equal(r.status, 403, url);
    }
  } finally {
    server.close();
    made.close();
  }
});
