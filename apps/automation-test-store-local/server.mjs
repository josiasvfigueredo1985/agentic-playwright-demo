// Tiny local shop — a deterministic test fixture, not a product.
//
// Deliberately boring by design (see README.md in this folder):
// Node built-ins only, server-rendered pages, in-memory state, seeded data.
// It mirrors the Sauce Demo flows the existing SL-01..SL-04 scenarios cover
// (valid login, locked-out user, price sorting, two-item checkout) so those
// scenarios can be ported against a target we control (issue #6), and so
// Phase 2 can seed breakages into it.
//
// Run:  node apps/automation-test-store-local/server.mjs (or `npm run store:local`)
// Env:  PORT (default 3000), HOST (default 0.0.0.0)

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------
// Seed data (deterministic — reset restores exactly this)
// ---------------------------------------------------------------------------

export const SEED_USERS = [
  { username: 'standard_user', password: 'secret_sauce', lockedOut: false },
  { username: 'locked_out_user', password: 'secret_sauce', lockedOut: true },
];

export const SEED_PRODUCTS = [
  { id: 'sauce-labs-backpack', name: 'Sauce Labs Backpack', priceCents: 2999, description: 'Carry all the things with the sleek, streamlined Sly Pack.' },
  { id: 'sauce-labs-bike-light', name: 'Sauce Labs Bike Light', priceCents: 999, description: 'A red light to keep you visible on your ride at night.' },
  { id: 'sauce-labs-bolt-t-shirt', name: 'Sauce Labs Bolt T-Shirt', priceCents: 1599, description: 'Get your testing superhero on with the Sauce Labs bolt T-shirt.' },
  { id: 'sauce-labs-fleece-jacket', name: 'Sauce Labs Fleece Jacket', priceCents: 4999, description: 'A midweight quarter-zip fleece jacket for cold testing days.' },
  { id: 'sauce-labs-onesie', name: 'Sauce Labs Onesie', priceCents: 799, description: 'Rib snap infant onesie for the junior automation engineer in development.' },
  { id: 'test-allthethings-t-shirt', name: 'Test.allTheThings() T-Shirt (Red)', priceCents: 1599, description: 'This classic Sauce Labs t-shirt is perfect for testing in the wild.' },
];

const TAX_RATE = 0.08;

function freshState() {
  return {
    users: structuredClone(SEED_USERS),
    products: structuredClone(SEED_PRODUCTS),
    sessions: new Map(), // sessionId -> { username, cart: [productId], checkout: {...}|null }
  };
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const money = (cents) => `$${(cents / 100).toFixed(2)}`;

const escapeHtml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

function layout({ title, username, cartCount, body }) {
  const header = username
    ? `<header>
         <span data-testid="app-logo">Swag Labs (local shop)</span>
         <nav aria-label="Main">
           <a href="/inventory" data-testid="nav-inventory">Products</a>
           <a href="/cart" data-testid="shopping-cart-link" aria-label="Shopping cart, ${cartCount} item${cartCount === 1 ? '' : 's'}">
             Cart <span data-testid="shopping-cart-badge">${cartCount}</span>
           </a>
           <form method="post" action="/logout">
             <button type="submit" data-testid="logout-button">Logout</button>
           </form>
         </nav>
       </header>`
    : '';
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(title)} | Local Shop</title></head>
<body>
${header}
<main>
${body}
</main>
</body>
</html>`;
}

function errorBox(message) {
  return message
    ? `<div role="alert" data-testid="error-message">${escapeHtml(message)}</div>`
    : '';
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

function loginPage(error = '') {
  return layout({
    title: 'Login',
    body: `
      <h1 data-testid="login-title">Swag Labs</h1>
      ${errorBox(error)}
      <form method="post" action="/login">
        <div>
          <label for="username">Username</label>
          <input id="username" name="username" type="text" autocomplete="username"
                 placeholder="Username" data-testid="username">
        </div>
        <div>
          <label for="password">Password</label>
          <input id="password" name="password" type="password" autocomplete="current-password"
                 placeholder="Password" data-testid="password">
        </div>
        <button type="submit" data-testid="login-button">Login</button>
      </form>
      <section aria-label="Seeded test users">
        <h2>Seeded test users</h2>
        <ul>
          <li><code>standard_user</code> / <code>secret_sauce</code></li>
          <li><code>locked_out_user</code> / <code>secret_sauce</code> (locked out)</li>
        </ul>
      </section>`,
  });
}

const SORT_OPTIONS = [
  { value: 'az', label: 'Name (A to Z)' },
  { value: 'za', label: 'Name (Z to A)' },
  { value: 'lohi', label: 'Price (low to high)' },
  { value: 'hilo', label: 'Price (high to low)' },
];

function sortProducts(products, sort) {
  const sorted = [...products];
  switch (sort) {
    case 'za':
      return sorted.sort((a, b) => b.name.localeCompare(a.name));
    case 'lohi':
      return sorted.sort((a, b) => a.priceCents - b.priceCents || a.name.localeCompare(b.name));
    case 'hilo':
      return sorted.sort((a, b) => b.priceCents - a.priceCents || a.name.localeCompare(b.name));
    case 'az':
    default:
      return sorted.sort((a, b) => a.name.localeCompare(b.name));
  }
}

function inventoryPage(session, { sort = 'az', query = '' } = {}) {
  const visible = sortProducts(
    session.products.filter((p) => p.name.toLowerCase().includes(query.toLowerCase())),
    sort,
  );
  const items = visible
    .map((product) => {
      const inCart = session.cart.includes(product.id);
      return `<li data-testid="inventory-item" data-product-id="${product.id}">
        <h2 data-testid="inventory-item-name">${escapeHtml(product.name)}</h2>
        <p data-testid="inventory-item-desc">${escapeHtml(product.description)}</p>
        <p data-testid="inventory-item-price">${money(product.priceCents)}</p>
        ${
          inCart
            ? `<form method="post" action="/cart/remove">
                 <input type="hidden" name="productId" value="${product.id}">
                 <button type="submit" data-testid="remove-${product.id}"
                         aria-label="Remove ${escapeHtml(product.name)} from cart">Remove</button>
               </form>`
            : `<form method="post" action="/cart/add">
                 <input type="hidden" name="productId" value="${product.id}">
                 <button type="submit" data-testid="add-to-cart-${product.id}"
                         aria-label="Add ${escapeHtml(product.name)} to cart">Add to cart</button>
               </form>`
        }
      </li>`;
    })
    .join('\n');

  return layout({
    title: 'Products',
    username: session.username,
    cartCount: session.cart.length,
    body: `
      <h1 data-testid="page-title">Products</h1>
      <form method="get" action="/inventory" role="search">
        <label for="search">Search products</label>
        <input id="search" name="q" type="search" value="${escapeHtml(query)}"
               placeholder="Search" data-testid="search-input">
        <label for="sort">Sort products</label>
        <select id="sort" name="sort" data-testid="product-sort-container">
          ${SORT_OPTIONS.map(
            (option) =>
              `<option value="${option.value}"${option.value === sort ? ' selected' : ''}>${option.label}</option>`,
          ).join('')}
        </select>
        <button type="submit" data-testid="apply-filters-button">Apply</button>
      </form>
      ${
        visible.length === 0
          ? '<p data-testid="no-results">No products match your search.</p>'
          : `<ul data-testid="inventory-list">${items}</ul>`
      }`,
  });
}

function cartItems(session) {
  return session.cart
    .map((id) => session.products.find((p) => p.id === id))
    .filter(Boolean);
}

function cartPage(session) {
  const items = cartItems(session);
  const rows = items
    .map(
      (product) => `<li data-testid="cart-item" data-product-id="${product.id}">
        <span data-testid="cart-item-name">${escapeHtml(product.name)}</span>
        <span data-testid="cart-item-price">${money(product.priceCents)}</span>
        <form method="post" action="/cart/remove">
          <input type="hidden" name="productId" value="${product.id}">
          <input type="hidden" name="returnTo" value="/cart">
          <button type="submit" data-testid="remove-${product.id}"
                  aria-label="Remove ${escapeHtml(product.name)} from cart">Remove</button>
        </form>
      </li>`,
    )
    .join('\n');
  const total = items.reduce((sum, p) => sum + p.priceCents, 0);

  return layout({
    title: 'Your Cart',
    username: session.username,
    cartCount: session.cart.length,
    body: `
      <h1 data-testid="page-title">Your Cart</h1>
      ${
        items.length === 0
          ? '<p data-testid="cart-empty">Your cart is empty.</p>'
          : `<ul data-testid="cart-list">${rows}</ul>
             <p>Item total: <span data-testid="cart-total">${money(total)}</span></p>`
      }
      <a href="/inventory" data-testid="continue-shopping">Continue Shopping</a>
      ${
        items.length === 0
          ? ''
          : '<a href="/checkout" data-testid="checkout-button">Checkout</a>'
      }`,
  });
}

function checkoutPage(session, { error = '', values = {} } = {}) {
  return layout({
    title: 'Checkout: Your Information',
    username: session.username,
    cartCount: session.cart.length,
    body: `
      <h1 data-testid="page-title">Checkout: Your Information</h1>
      ${errorBox(error)}
      <form method="post" action="/checkout">
        <div>
          <label for="first-name">First Name</label>
          <input id="first-name" name="firstName" type="text" autocomplete="given-name"
                 placeholder="First Name" data-testid="firstName"
                 value="${escapeHtml(values.firstName ?? '')}">
        </div>
        <div>
          <label for="last-name">Last Name</label>
          <input id="last-name" name="lastName" type="text" autocomplete="family-name"
                 placeholder="Last Name" data-testid="lastName"
                 value="${escapeHtml(values.lastName ?? '')}">
        </div>
        <div>
          <label for="postal-code">Zip/Postal Code</label>
          <input id="postal-code" name="postalCode" type="text" autocomplete="postal-code"
                 placeholder="Zip/Postal Code" data-testid="postalCode"
                 value="${escapeHtml(values.postalCode ?? '')}">
        </div>
        <a href="/cart" data-testid="cancel-button">Cancel</a>
        <button type="submit" data-testid="continue-button">Continue</button>
      </form>`,
  });
}

function overviewPage(session) {
  const items = cartItems(session);
  const subtotal = items.reduce((sum, p) => sum + p.priceCents, 0);
  const tax = Math.round(subtotal * TAX_RATE);
  const rows = items
    .map(
      (product) => `<li data-testid="cart-item" data-product-id="${product.id}">
        <span data-testid="cart-item-name">${escapeHtml(product.name)}</span>
        <span data-testid="cart-item-price">${money(product.priceCents)}</span>
      </li>`,
    )
    .join('\n');

  return layout({
    title: 'Checkout: Overview',
    username: session.username,
    cartCount: session.cart.length,
    body: `
      <h1 data-testid="page-title">Checkout: Overview</h1>
      <ul data-testid="cart-list">${rows}</ul>
      <p>Item total: <span data-testid="subtotal-label">${money(subtotal)}</span></p>
      <p>Tax: <span data-testid="tax-label">${money(tax)}</span></p>
      <p>Total: <span data-testid="total-label">${money(subtotal + tax)}</span></p>
      <a href="/inventory" data-testid="cancel-button">Cancel</a>
      <form method="post" action="/checkout/finish">
        <button type="submit" data-testid="finish-button">Finish</button>
      </form>`,
  });
}

function completePage(session) {
  return layout({
    title: 'Checkout: Complete!',
    username: session.username,
    cartCount: session.cart.length,
    body: `
      <h1 data-testid="page-title">Checkout: Complete!</h1>
      <h2 data-testid="complete-header">Thank you for your order!</h2>
      <p data-testid="complete-text">Your order has been dispatched, and will arrive just as fast as the pony can get there!</p>
      <a href="/inventory" data-testid="back-to-products">Back Home</a>`,
  });
}

// ---------------------------------------------------------------------------
// HTTP plumbing
// ---------------------------------------------------------------------------

function parseCookies(req) {
  const cookies = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name) cookies[name] = decodeURIComponent(rest.join('='));
  }
  return cookies;
}

async function readForm(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

function sendHtml(res, status, html, headers = {}) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers });
  res.end(html);
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
}

function redirect(res, location, headers = {}) {
  res.writeHead(303, { location, ...headers });
  res.end();
}

export function createShopServer() {
  let state = freshState();

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const { pathname } = url;
      const method = req.method ?? 'GET';

      // Test-fixture endpoints (no auth): liveness + deterministic reset.
      if (pathname === '/healthz' && method === 'GET') {
        return sendJson(res, 200, { status: 'ok' });
      }
      if (pathname === '/__reset' && method === 'POST') {
        state = freshState();
        return sendJson(res, 200, { status: 'reset' });
      }

      const sessionId = parseCookies(req).shop_session;
      const stored = sessionId ? state.sessions.get(sessionId) : undefined;
      const session = stored
        ? { ...stored, products: state.products }
        : undefined;

      if (pathname === '/' && method === 'GET') {
        return redirect(res, session ? '/inventory' : '/login');
      }

      if (pathname === '/login' && method === 'GET') {
        if (session) return redirect(res, '/inventory');
        return sendHtml(res, 200, loginPage());
      }

      if (pathname === '/login' && method === 'POST') {
        const form = await readForm(req);
        const username = form.get('username') ?? '';
        const password = form.get('password') ?? '';
        if (!username) {
          return sendHtml(res, 200, loginPage('Epic sadface: Username is required'));
        }
        if (!password) {
          return sendHtml(res, 200, loginPage('Epic sadface: Password is required'));
        }
        const user = state.users.find(
          (u) => u.username === username && u.password === password,
        );
        if (!user) {
          return sendHtml(
            res,
            200,
            loginPage('Epic sadface: Username and password do not match any user in this service'),
          );
        }
        if (user.lockedOut) {
          return sendHtml(
            res,
            200,
            loginPage('Epic sadface: Sorry, this user has been locked out.'),
          );
        }
        const id = randomUUID();
        state.sessions.set(id, { username: user.username, cart: [], checkout: null });
        return redirect(res, '/inventory', {
          'set-cookie': `shop_session=${id}; HttpOnly; Path=/; SameSite=Lax`,
        });
      }

      // Everything below requires an authenticated session.
      if (!session) return redirect(res, '/login');

      if (pathname === '/logout' && method === 'POST') {
        state.sessions.delete(sessionId);
        return redirect(res, '/login', {
          'set-cookie': 'shop_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0',
        });
      }

      if (pathname === '/inventory' && method === 'GET') {
        const sort = url.searchParams.get('sort') ?? 'az';
        const query = url.searchParams.get('q') ?? '';
        return sendHtml(res, 200, inventoryPage(session, { sort, query }));
      }

      if (pathname === '/cart/add' && method === 'POST') {
        const form = await readForm(req);
        const productId = form.get('productId');
        if (
          state.products.some((p) => p.id === productId) &&
          !stored.cart.includes(productId)
        ) {
          stored.cart.push(productId);
        }
        return redirect(res, '/inventory');
      }

      if (pathname === '/cart/remove' && method === 'POST') {
        const form = await readForm(req);
        const productId = form.get('productId');
        stored.cart = stored.cart.filter((id) => id !== productId);
        return redirect(res, form.get('returnTo') === '/cart' ? '/cart' : '/inventory');
      }

      if (pathname === '/cart' && method === 'GET') {
        return sendHtml(res, 200, cartPage(session));
      }

      if (pathname === '/checkout' && method === 'GET') {
        if (stored.cart.length === 0) return redirect(res, '/cart');
        return sendHtml(res, 200, checkoutPage(session));
      }

      if (pathname === '/checkout' && method === 'POST') {
        const form = await readForm(req);
        const values = {
          firstName: form.get('firstName') ?? '',
          lastName: form.get('lastName') ?? '',
          postalCode: form.get('postalCode') ?? '',
        };
        if (!values.firstName) {
          return sendHtml(res, 200, checkoutPage(session, { error: 'Error: First Name is required', values }));
        }
        if (!values.lastName) {
          return sendHtml(res, 200, checkoutPage(session, { error: 'Error: Last Name is required', values }));
        }
        if (!values.postalCode) {
          return sendHtml(res, 200, checkoutPage(session, { error: 'Error: Postal Code is required', values }));
        }
        stored.checkout = values;
        return redirect(res, '/checkout/overview');
      }

      if (pathname === '/checkout/overview' && method === 'GET') {
        if (!stored.checkout || stored.cart.length === 0) return redirect(res, '/cart');
        return sendHtml(res, 200, overviewPage(session));
      }

      if (pathname === '/checkout/finish' && method === 'POST') {
        if (!stored.checkout || stored.cart.length === 0) return redirect(res, '/cart');
        stored.cart = [];
        stored.checkout = null;
        return redirect(res, '/checkout/complete');
      }

      if (pathname === '/checkout/complete' && method === 'GET') {
        return sendHtml(res, 200, completePage(session));
      }

      return sendHtml(
        res,
        404,
        layout({
          title: 'Not Found',
          username: session.username,
          cartCount: session.cart.length,
          body: '<h1 data-testid="page-title">404 — Not Found</h1>',
        }),
      );
    } catch (error) {
      console.error(error);
      return sendJson(res, 500, { status: 'error' });
    }
  });

  return server;
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';
  createShopServer().listen(port, host, () => {
    const displayHost = host === '0.0.0.0' ? 'localhost' : host;
    console.log(`Local shop listening on http://${displayHost}:${port}`);
  });
}
