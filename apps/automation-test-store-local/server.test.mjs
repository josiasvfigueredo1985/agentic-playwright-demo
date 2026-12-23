// Smoke tests for the local shop fixture. Run from the repo root:
//   npm run test:local-app
// Uses only Node built-ins (node:test + fetch) — no new dependencies.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createShopServer } from './server.mjs';

let server;
let base;

before(async () => {
  server = createShopServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

async function request(path, { method = 'GET', form, cookie } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
  return { response, text: await response.text() };
}

async function login(username = 'standard_user', password = 'secret_sauce') {
  const { response } = await request('/login', {
    method: 'POST',
    form: { username, password },
  });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/inventory');
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie?.startsWith('shop_session='));
  return cookie;
}

test('health endpoint responds ok', async () => {
  const { response, text } = await request('/healthz');
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(text), { status: 'ok' });
});

test('unauthenticated inventory redirects to login', async () => {
  const { response } = await request('/inventory');
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/login');
});

test('locked-out user sees the locked-out error and stays on login', async () => {
  const { response, text } = await request('/login', {
    method: 'POST',
    form: { username: 'locked_out_user', password: 'secret_sauce' },
  });
  assert.equal(response.status, 200);
  assert.match(text, /Epic sadface: Sorry, this user has been locked out\./);
});

test('valid login reaches the catalog with seeded products', async () => {
  const cookie = await login();
  const { response, text } = await request('/inventory', { cookie });
  assert.equal(response.status, 200);
  assert.match(text, /data-testid="page-title">Products</);
  assert.match(text, /Sauce Labs Backpack/);
  assert.match(text, /\$29\.99/);
});

test('sorting by price low to high puts the Onesie first at $7.99', async () => {
  const cookie = await login();
  const { text } = await request('/inventory?sort=lohi', { cookie });
  const firstItem = text.indexOf('data-testid="inventory-item"');
  const firstName = text.slice(firstItem).match(/inventory-item-name">([^<]+)</)[1];
  const firstPrice = text.slice(firstItem).match(/inventory-item-price">([^<]+)</)[1];
  assert.equal(firstName, 'Sauce Labs Onesie');
  assert.equal(firstPrice, '$7.99');
});

test('full checkout: two items, validation, totals, confirmation, cart cleared', async () => {
  const cookie = await login();
  for (const productId of ['sauce-labs-backpack', 'sauce-labs-bike-light']) {
    const { response } = await request('/cart/add', {
      method: 'POST',
      form: { productId },
      cookie,
    });
    assert.equal(response.status, 303);
  }

  const cart = await request('/cart', { cookie });
  assert.match(cart.text, /data-testid="cart-total">\$39\.98</);

  const missingPostal = await request('/checkout', {
    method: 'POST',
    form: { firstName: 'John', lastName: 'Doe', postalCode: '' },
    cookie,
  });
  assert.match(missingPostal.text, /Error: Postal Code is required/);

  const checkout = await request('/checkout', {
    method: 'POST',
    form: { firstName: 'John', lastName: 'Doe', postalCode: '12345' },
    cookie,
  });
  assert.equal(checkout.response.headers.get('location'), '/checkout/overview');

  const overview = await request('/checkout/overview', { cookie });
  assert.match(overview.text, /data-testid="subtotal-label">\$39\.98</);
  assert.match(overview.text, /data-testid="tax-label">\$3\.20</);
  assert.match(overview.text, /data-testid="total-label">\$43\.18</);

  const finish = await request('/checkout/finish', { method: 'POST', cookie });
  assert.equal(finish.response.headers.get('location'), '/checkout/complete');

  const complete = await request('/checkout/complete', { cookie });
  assert.match(complete.text, /Thank you for your order!/);

  const emptyCart = await request('/cart', { cookie });
  assert.match(emptyCart.text, /data-testid="cart-empty"/);
});

test('reset restores seeded state and invalidates sessions', async () => {
  const cookie = await login();
  await request('/cart/add', {
    method: 'POST',
    form: { productId: 'sauce-labs-onesie' },
    cookie,
  });

  const { response, text } = await request('/__reset', { method: 'POST' });
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(text), { status: 'reset' });

  const afterReset = await request('/inventory', { cookie });
  assert.equal(afterReset.response.status, 303);
  assert.equal(afterReset.response.headers.get('location'), '/login');

  const freshCookie = await login();
  const cart = await request('/cart', { cookie: freshCookie });
  assert.match(cart.text, /data-testid="cart-empty"/);
});
