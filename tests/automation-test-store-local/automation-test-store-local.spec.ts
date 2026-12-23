import { test, expect } from "@fixtures/base";
import { CheckoutPage } from "../../src/business/pages/automation-test-store-local/checkout.page";
import { InventoryPage } from "../../src/business/pages/automation-test-store-local/inventory.page";
import { LoginPage } from "../../src/business/pages/automation-test-store-local/login.page";

// SH-01…SH-04: SL-01…SL-04 ported to the local shop (issue #6). These
// replace the issue #5 wiring smoke tests, which only proved the default
// project could reach the shop; the scenarios below assert the same
// behavior as the Sauce Demo originals against the deterministic target.
test.describe("Automation Test Store (local app) shopping cart", () => {
  let login: LoginPage;
  let inventory: InventoryPage;
  let checkout: CheckoutPage;

  test.beforeEach(async ({ page, request, actions }) => {
    // Deterministic seed state per test; no order dependence. The shop is
    // shared across tests in a run, so reset sessions/carts up front.
    const reset = await request.post("/__reset");
    expect(reset.ok()).toBeTruthy();

    login = new LoginPage(page, actions);
    inventory = new InventoryPage(page, actions);
    checkout = new CheckoutPage(page, actions);
    await login.goto();
  });

  test("[SH-01] Valid login with standard credentials", async ({ page }) => {
    await login.fillUsername("standard_user");
    await login.fillPassword("secret_sauce");
    await login.clickLogin();

    await expect(inventory.title).toHaveText("Products");
    await expect(page).toHaveURL(/\/inventory$/);
  });

  test("[SH-02] Login attempt with locked-out user", async ({ page }) => {
    await login.fillUsername("locked_out_user");
    await login.fillPassword("secret_sauce");
    await login.clickLogin();

    await expect(page).not.toHaveURL(/\/inventory$/);
    await expect(login.loginButton).toBeVisible();
    await expect(login.error).toHaveText(
      "Epic sadface: Sorry, this user has been locked out.",
    );
  });

  test("[SH-03] Sort products by price ascending", async () => {
    await login.loginAs("standard_user");
    await expect(inventory.title).toHaveText("Products");

    await inventory.sortBy("Price (low to high)");

    const first = inventory.items.first();
    await expect(first.getByTestId("inventory-item-name")).toHaveText(
      "Sauce Labs Onesie",
    );
    await expect(first.getByTestId("inventory-item-price")).toHaveText("$7.99");
  });

  test("[SH-04] Complete end-to-end checkout flow", async ({ page }) => {
    await login.loginAs("standard_user");
    await expect(inventory.title).toHaveText("Products");

    await inventory.addToCart("Sauce Labs Backpack");
    await inventory.addToCart("Sauce Labs Bike Light");
    await expect(inventory.cartBadge).toHaveText("2");
    await inventory.openCart();
    await checkout.proceedToCheckout();
    await checkout.fillFirstName("John");
    await checkout.fillLastName("Doe");
    await checkout.fillZipCode("12345");
    await checkout.continueToOverview();
    await checkout.finish();

    await expect(checkout.confirmation).toBeVisible();
    await expect(page).toHaveURL(/\/checkout\/complete$/);
  });

  test("[SH-05] Checkout overview shows item total, tax and total", async () => {
    await login.loginAs("standard_user");
    await expect(inventory.title).toHaveText("Products");

    await inventory.addToCart("Sauce Labs Fleece Jacket");
    await inventory.addToCart("Sauce Labs Onesie");
    await inventory.openCart();
    await checkout.proceedToCheckout();
    await checkout.fillFirstName("John");
    await checkout.fillLastName("Doe");
    await checkout.fillZipCode("12345");
    await checkout.continueToOverview();

    await expect(checkout.itemTotal).toHaveText("$57.98");
    await expect(checkout.tax).toHaveText("$4.64");
    await expect(checkout.total).toHaveText("$62.62");
  });
});
