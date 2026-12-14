import { test, expect } from "@fixtures/base";

// Wiring smoke test for the local shop target (issue #5): proves the
// default `shop` project runs green offline against the app Playwright
// auto-starts via webServer. The SL-01…SL-04 scenario port (SH-01…SH-04)
// is issue #6 and will replace/extend this file through the agent flow.
test.describe("Local shop (default target)", () => {
  test.beforeEach(async ({ request }) => {
    // Deterministic seed state per test; no order dependence.
    const reset = await request.post("/__reset");
    expect(reset.ok()).toBeTruthy();
  });

  test("[SHOP-SMOKE] Seeded user can log in and sees the catalog", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByTestId("username").fill("standard_user");
    await page.getByTestId("password").fill("secret_sauce");
    await page.getByTestId("login-button").click();

    await expect(page.getByTestId("page-title")).toHaveText("Products");
    await expect(page.getByTestId("inventory-item")).toHaveCount(6);
  });

  test("[SHOP-SMOKE] Locked-out user sees the locked-out error", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByTestId("username").fill("locked_out_user");
    await page.getByTestId("password").fill("secret_sauce");
    await page.getByTestId("login-button").click();

    await expect(page.getByTestId("error-message")).toHaveText(
      "Epic sadface: Sorry, this user has been locked out.",
    );
    await expect(page.getByTestId("login-button")).toBeVisible();
  });
});
