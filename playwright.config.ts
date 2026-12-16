import { defineConfig } from "@playwright/test";

// Default target: the in-repo local shop (apps/shop/), so `npm test` is
// deterministic and needs no live third-party site. The shop is started
// automatically via the webServer block below (or reused when already
// running, e.g. via `docker compose up` or `npm run shop`).
// Override its location with SHOP_URL (default http://localhost:3000).
const shopUrl = process.env.SHOP_URL ?? "http://localhost:3000";
const shop = new URL(shopUrl);
const shopIsLocal = ["localhost", "127.0.0.1", "::1"].includes(shop.hostname);
const shopPort = shop.port || "3000";

// Live third-party targets (saucedemo, automation-test-store) are always
// defined below, but they are opt-in at selection time, not at definition
// time: `npm test` selects only the shop project (see package.json), and
// the live projects run via `npm run test:external` or an explicit
// `--project=...` (nightly/manual CI). A green default run must mean the
// same thing every time, and someone else's downtime or redesign should
// not read as this repo's flake.
//
// Do not reintroduce conditional project definitions (e.g. gated on an
// env var or on sniffing `--project` from process.argv): Playwright
// worker processes reload this config without the CLI's argv flags, so
// conditionally defined projects vanish in the worker and every test
// fails instantly with `Project "<name>" not found in the worker
// process` — that is exactly how the first nightly External run failed
// without a single test reaching a live site.

export default defineConfig({
  testDir: "./tests",
  // fullyParallel lets CI sharding split individual tests across shards.
  // With it off, sharding is per-file and shard 2/2 received 0 of 9 tests,
  // passing vacuously while shard 1/2 ran everything. Tests are
  // independent (fresh context + beforeEach navigation), and workers: 1
  // still serializes execution within each shard.
  fullyParallel: true,
  workers: 1,
  // One retry in CI only, so `trace: "on-first-retry"` below actually
  // produces a trace for a flaky failure instead of being dead config.
  // Locally retries stay 0: fail fast, see the real failure immediately,
  // and never let a retry mask a bug you are actively debugging.
  // A CI test that passes only on retry is a flake signal to triage,
  // not a pass to ignore (Phase 3 retry telemetry builds on this).
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ["html", { outputFolder: ".playwright-results/report", open: "never" }],
    ["list"],
  ],
  outputDir: ".playwright-results/artifacts",
  use: {
    browserName: "chromium",
    screenshot: "only-on-failure",
    trace: "on-first-retry",
  },
  // Auto-start the shop for local/CI runs. CI uses webServer rather than a
  // compose service: one mechanism everywhere, no Docker dependency on the
  // runner, and the same command contributors run locally. Compose remains
  // available for running the fixture standalone (see docker-compose.yml);
  // when it (or `npm run shop`) is already up, Playwright reuses it.
  // A non-local SHOP_URL means the shop is managed elsewhere: don't start one.
  // Note: webServer is global, so external-only runs also start the shop
  // (a tiny dependency-free Node server) even though they never use it.
  // That is harmless and keeps one simple mechanism; gating it on the
  // requested projects would mean sniffing argv again (see above).
  webServer: shopIsLocal
    ? {
        command: "node apps/shop/server.mjs",
        url: `${shopUrl}/healthz`,
        env: { HOST: "127.0.0.1", PORT: shopPort },
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
      }
    : undefined,
  projects: [
    {
      name: "shop",
      testDir: "./tests/shop",
      use: { baseURL: shopUrl, testIdAttribute: "data-testid" },
    },
    {
      name: "saucedemo",
      testDir: "./tests/saucedemo",
      use: { baseURL: "https://saucedemo.com", testIdAttribute: "data-test" },
    },
    {
      name: "automation-test-store",
      testDir: "./tests/automation-test-store",
      use: { baseURL: "https://automationteststore.com" },
    },
  ],
  timeout: 30_000,
});
