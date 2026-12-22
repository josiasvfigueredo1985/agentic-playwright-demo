import type { Locator, Page } from "@playwright/test";
import type { GuardedActions } from "../../../framework/utils/guarded-actions";

export class CheckoutPage {
  readonly checkoutButton: Locator;
  readonly firstName: Locator;
  readonly lastName: Locator;
  readonly zipCode: Locator;
  readonly continueButton: Locator;
  readonly finishButton: Locator;
  readonly confirmation: Locator;
  readonly itemTotal: Locator;
  readonly tax: Locator;
  readonly total: Locator;

  constructor(page: Page, private readonly actions: GuardedActions) {
    this.itemTotal = page.getByTestId("subtotal-label");
    this.tax = page.getByTestId("tax-label");
    this.total = page.getByTestId("total-label");
    this.checkoutButton = page.getByRole("link", { name: "Checkout" });
    this.firstName = page.getByPlaceholder("First Name");
    this.lastName = page.getByPlaceholder("Last Name");
    this.zipCode = page.getByPlaceholder("Zip/Postal Code");
    this.continueButton = page.getByRole("button", { name: "Continue" });
    this.finishButton = page.getByRole("button", { name: "Finish" });
    this.confirmation = page.getByRole("heading", {
      name: "Thank you for your order!",
    });
  }

  async proceedToCheckout() {
    await this.actions.click(this.checkoutButton);
  }

  async fillFirstName(value: string) {
    await this.firstName.fill(value);
  }

  async fillLastName(value: string) {
    await this.lastName.fill(value);
  }

  async fillZipCode(value: string) {
    await this.zipCode.fill(value);
  }

  async continueToOverview() {
    await this.actions.click(this.continueButton);
  }

  async finish() {
    await this.actions.click(this.finishButton);
  }
}
