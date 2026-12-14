import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  // fullyParallel lets CI sharding split individual tests across shards.
  // With it off, sharding is per-file and shard 2/2 received 0 of 9 tests,
  // passing vacuously while shard 1/2 ran everything. Tests are
  // independent (fresh context + beforeEach navigation), and workers: 1
  // still serializes execution within each shard.
  fullyParallel: true,
  workers: 1,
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
  projects: [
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
