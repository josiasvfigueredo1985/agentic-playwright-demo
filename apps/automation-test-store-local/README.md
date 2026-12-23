# Automation Test Store (local app)

A tiny, deterministic store used as the default test target for this repo
(Phase 1, issue #4). It exists so tests and evaluation runs don't depend on
live third-party sites, and so breakages can be seeded into a target we
control (Phase 2).

The fixture's current products and scenarios differ from the live
Automation Test Store; it is not a behaviorally equivalent replica.

**It is a test fixture, not a product.** Keep it deliberately boring: no
framework, no auth library, no database, no build step, no new dependencies
(Node built-ins only), no features beyond what a scenario needs. Resist
growing it — every feature here is maintenance that doesn't test anything.

## Run it

From the repo root:

```bash
npm run store:local    # http://localhost:3000
```

Or directly:

```bash
node apps/automation-test-store-local/server.mjs
PORT=3001 node apps/automation-test-store-local/server.mjs   # custom port
```

Or with Docker Compose from the repo root (issue #5):

```bash
docker compose up -d --wait   # http://localhost:3000, healthcheck-gated
npm test                      # Playwright reuses the running local app
docker compose down
```

`AUTOMATION_TEST_STORE_LOCAL_PORT=3001 docker compose up -d --wait`
changes the host port (keep
`AUTOMATION_TEST_STORE_LOCAL_URL=http://localhost:3001` in sync for
tests). You usually don't need Compose at all: `npm test` auto-starts
the local app via Playwright's
`webServer` block, locally and in CI.

Smoke tests for the fixture itself:

```bash
npm run test:local-app
```

## Seeded data

Deterministic on every start and after every reset.

Users:

| Username          | Password       | Notes      |
| ----------------- | -------------- | ---------- |
| `standard_user`   | `secret_sauce` | Happy path |
| `locked_out_user` | `secret_sauce` | Locked out |

Products (name — price): Sauce Labs Backpack — $29.99, Sauce Labs Bike
Light — $9.99, Sauce Labs Bolt T-Shirt — $15.99, Sauce Labs Fleece Jacket —
$49.99, Sauce Labs Onesie — $7.99 (cheapest), Test.allTheThings() T-Shirt
(Red) — $15.99.

The local-app scenarios (SH-01…SH-05) cover valid and locked-out login,
sorting by `Price (low to high)` with the Onesie first at $7.99, and
two-item checkout ending in `Thank you for your order!`. Checkout
validates first name, last name, and postal code; the overview shows item
total, 8% tax, and total. The catalog also supports a simple name search.
These tests run against this local fixture; they do not test the live
Automation Test Store.

## Test-fixture endpoints

| Endpoint       | Purpose                                                        |
| -------------- | -------------------------------------------------------------- |
| `GET /healthz` | Liveness probe; returns `{"status":"ok"}`.                     |
| `POST /__reset`| Restores seeded users/products and clears all sessions/carts. |

State is in-memory and per-session (cookie-based). Nothing is persisted, and
the app makes no external network calls.

## Selectors

Every interactive element has both a stable `data-testid` (e.g.
`username`, `login-button`, `add-to-cart-sauce-labs-backpack`,
`product-sort-container`, `shopping-cart-badge`, `checkout-button`,
`firstName`, `continue-button`, `finish-button`, `complete-header`) and a
proper accessible name/label, so locator-quality experiments can compare
strategies. Changing a `data-testid` or a label is a deliberate breakage —
Phase 2 seeds those on purpose; don't do it casually.
